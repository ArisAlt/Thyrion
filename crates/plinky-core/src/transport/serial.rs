//! Native serial transport (ADR-005). Serial sessions are opened directly
//! instead of through plink, because plink has no way to send a Break.
//! Line settings still come from PuTTY's own session keys, so the same
//! session opens identically in real PuTTY.

use std::collections::BTreeMap;
#[cfg(not(windows))]
use std::io::{ErrorKind, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc as std_mpsc;
use std::sync::Arc;
use std::time::Duration;

#[cfg(not(windows))]
use serialport::SerialPort;
use serialport::{DataBits, FlowControl, Parity, StopBits};
use tokio::sync::mpsc;

use crate::errors::{PlinkyError, Result};
use crate::transport::Transport;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SerialConfig {
    pub line: String,
    pub baud: u32,
    pub data_bits: DataBits,
    pub parity: Parity,
    pub stop_bits: StopBits,
    pub flow_control: FlowControl,
}

fn bad(key: &str, msg: impl std::fmt::Display) -> PlinkyError {
    PlinkyError::ProcessError(format!("Serial setting {key}: {msg}"))
}

fn int_key(extra: &BTreeMap<String, String>, key: &str, default: u32) -> Result<u32> {
    match extra.get(key).map(|v| v.trim()).filter(|v| !v.is_empty()) {
        None => Ok(default),
        Some(v) => v.parse().map_err(|_| bad(key, format!("not a number: {v:?}"))),
    }
}

impl SerialConfig {
    /// Reads PuTTY's serial keys (putty-compat keeps them in `extra`) with
    /// PuTTY's own defaults. Settings the native driver can't reproduce
    /// faithfully are refused rather than silently approximated.
    pub fn from_putty_keys(extra: &BTreeMap<String, String>) -> Result<Self> {
        let line = extra.get("SerialLine").map(|v| v.trim()).unwrap_or("");
        if line.is_empty() {
            return Err(bad("SerialLine", "no serial device set (e.g. /dev/ttyUSB0 or COM3)"));
        }
        let data_bits = match int_key(extra, "SerialDataBits", 8)? {
            5 => DataBits::Five,
            6 => DataBits::Six,
            7 => DataBits::Seven,
            8 => DataBits::Eight,
            n => return Err(bad("SerialDataBits", format!("{n} (must be 5-8)"))),
        };
        // PuTTY stores stop bits in halves: 2 = 1, 3 = 1.5, 4 = 2.
        let stop_bits = match int_key(extra, "SerialStopHalfbits", 2)? {
            2 => StopBits::One,
            4 => StopBits::Two,
            3 => return Err(bad("SerialStopHalfbits", "1.5 stop bits isn't supported")),
            n => return Err(bad("SerialStopHalfbits", n)),
        };
        // PuTTY: 0 none, 1 odd, 2 even, 3 mark, 4 space.
        let parity = match int_key(extra, "SerialParity", 0)? {
            0 => Parity::None,
            1 => Parity::Odd,
            2 => Parity::Even,
            3 | 4 => return Err(bad("SerialParity", "mark/space parity isn't supported")),
            n => return Err(bad("SerialParity", n)),
        };
        // PuTTY: 0 none, 1 XON/XOFF (its default), 2 RTS/CTS, 3 DSR/DTR.
        let flow_control = match int_key(extra, "SerialFlowControl", 1)? {
            0 => FlowControl::None,
            1 => FlowControl::Software,
            2 => FlowControl::Hardware,
            3 => return Err(bad("SerialFlowControl", "DSR/DTR flow control isn't supported")),
            n => return Err(bad("SerialFlowControl", n)),
        };
        Ok(Self {
            line: line.to_string(),
            baud: int_key(extra, "SerialSpeed", 9600)?,
            data_bits,
            parity,
            stop_bits,
            flow_control,
        })
    }
}

pub struct SerialTransport {
    /// Kept for break control; reads and writes use their own clones.
    #[cfg(not(windows))]
    port: serialport::TTYPort,
    /// The line's own low_latency setting, put back on close.
    #[cfg(target_os = "linux")]
    low_latency: Option<linux::LowLatency>,
    /// Shared with the reader and writer threads; the line closes when the
    /// last of the three lets go.
    #[cfg(windows)]
    port: Arc<win::ComPort>,
    writer_tx: std_mpsc::Sender<Vec<u8>>,
    alive: Arc<AtomicBool>,
    /// The line this transport opened: a saved session moved to another
    /// one needs a reconnect, not a reconfigure.
    line: String,
    /// Last, so that it is dropped after the port.
    _hold: Arc<LineHold>,
}

/// Whether two names are the same line: COM names are case-insensitive,
/// and `\\.\COM10` is COM10.
fn same_line(a: &str, b: &str) -> bool {
    let bare = |s: &str| s.trim().trim_start_matches(r"\\.\").to_string();
    if cfg!(windows) { bare(a).eq_ignore_ascii_case(&bare(b)) } else { a.trim() == b.trim() }
}

#[cfg(not(windows))]
fn is_wait(e: &std::io::Error) -> bool {
    matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::Interrupted | ErrorKind::WouldBlock)
}

/// A line this process has open, kept by everything that holds its handle
/// (the transport and both its threads) and let go after the handle.
struct LineHold {
    line: String,
    alive: Arc<AtomicBool>,
}

static HELD: std::sync::Mutex<Vec<std::sync::Weak<LineHold>>> = std::sync::Mutex::new(Vec::new());

/// How long a closed line may take to let go of its handle: its threads
/// notice within 100 ms, 250 ms on Windows.
const RELEASE_WAIT: Duration = Duration::from_secs(1);

impl LineHold {
    /// Registers an open line. Call once it is open.
    fn new(line: &str, alive: Arc<AtomicBool>) -> Arc<Self> {
        let hold = Arc::new(Self { line: line.to_string(), alive });
        HELD.lock().unwrap().push(Arc::downgrade(&hold));
        hold
    }

    /// Waits for a closed session on `line` to let go of it. Reconnect
    /// closes and opens at once, and the old handle, still open for those
    /// 100 ms, had the line "in use": every Reconnect on a live console
    /// failed. A line another tab still uses is not waited for.
    fn wait_for_release(line: &str) {
        let until = std::time::Instant::now() + RELEASE_WAIT;
        while std::time::Instant::now() < until {
            let closing = {
                let mut held = HELD.lock().unwrap();
                held.retain(|h| h.strong_count() > 0);
                held.iter().filter_map(|h| h.upgrade()).any(|h| same_line(&h.line, line) && !h.alive.load(Ordering::Relaxed))
            };
            if !closing {
                return;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}

impl SerialTransport {
    /// Opens the line and starts a reader thread forwarding bytes to
    /// `out_tx`. When the device goes away (unplugged) the thread exits and
    /// drops `out_tx`, which the session manager reports as a closed session.
    #[cfg(not(windows))]
    pub fn open(config: &SerialConfig, out_tx: mpsc::UnboundedSender<Vec<u8>>) -> Result<Self> {
        LineHold::wait_for_release(&config.line);
        let open_err = |e: serialport::Error| {
            PlinkyError::ProcessError(format!("Failed to open serial line {}: {e}", config.line))
        };
        let port = serialport::new(&config.line, config.baud)
            .data_bits(config.data_bits)
            .parity(config.parity)
            .stop_bits(config.stop_bits)
            .flow_control(config.flow_control)
            .timeout(Duration::from_millis(100))
            .open_native()
            .map_err(open_err)?;
        #[cfg(target_os = "linux")]
        let low_latency = linux::LowLatency::set(std::os::fd::AsRawFd::as_raw_fd(&port));
        let mut reader = port.try_clone().map_err(open_err)?;
        let writer = port.try_clone().map_err(open_err)?;

        let alive = Arc::new(AtomicBool::new(true));
        let hold = LineHold::new(&config.line, alive.clone());
        let alive_reader = alive.clone();
        let reader_hold = hold.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while alive_reader.load(Ordering::Relaxed) {
                match reader.read(&mut buf) {
                    // A hung-up tty reads as EOF, not "no data yet".
                    Ok(0) => break,
                    Ok(n) => {
                        if out_tx.send(buf[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                    Err(e) if is_wait(&e) => {}
                    Err(_) => break,
                }
            }
            alive_reader.store(false, Ordering::Relaxed);
            drop(reader);
            drop(reader_hold);
        });

        // Writes run on their own thread so a slow line never holds the
        // session registry's lock: at 9600 baud a pasted config drains at
        // ~1 KB/s, and a device's XOFF can pause it for as long as it likes.
        // A timeout here is that wait, not a failure.
        let (writer_tx, writer_rx) = std_mpsc::channel::<Vec<u8>>();
        let alive_writer = alive.clone();
        let writer_hold = hold.clone();
        std::thread::spawn(move || {
            // Dropped in reverse order: the handle, then the hold.
            let _hold = writer_hold;
            let mut writer = writer;
            for data in writer_rx {
                let mut sent = 0;
                while sent < data.len() {
                    if !alive_writer.load(Ordering::Relaxed) {
                        return;
                    }
                    match writer.write(&data[sent..]) {
                        Ok(n) => sent += n,
                        Err(e) if is_wait(&e) => {}
                        Err(_) => {
                            alive_writer.store(false, Ordering::Relaxed);
                            return;
                        }
                    }
                }
            }
        });

        Ok(Self {
            port,
            #[cfg(target_os = "linux")]
            low_latency,
            writer_tx,
            alive,
            line: config.line.clone(),
            _hold: hold,
        })
    }

    /// As on Unix, but on a line opened for overlapped I/O, the way PuTTY
    /// opens it (windows/winser.c).
    ///
    /// The serialport crate opens COM ports for synchronous I/O, and its
    /// `try_clone` duplicates that handle: one file object, on which Windows
    /// runs one I/O call at a time. Every keystroke's write queued behind the
    /// reader's waiting read. Its timeouts (MAXDWORD, MAXDWORD, 100 ms) are
    /// a special case Windows' own serial driver honours and USB adapter
    /// drivers need not: where it isn't, the read waits for data, the key
    /// never reaches the device, and nothing echoes until the device prints
    /// something of its own. Reported as typed letters appearing 5-10 s late,
    /// sometimes.
    #[cfg(windows)]
    pub fn open(config: &SerialConfig, out_tx: mpsc::UnboundedSender<Vec<u8>>) -> Result<Self> {
        LineHold::wait_for_release(&config.line);
        let port = win::ComPort::open(config)
            .map(Arc::new)
            .map_err(|e| PlinkyError::ProcessError(format!("Failed to open serial line {}: {e}", config.line)))?;

        let alive = Arc::new(AtomicBool::new(true));
        let hold = LineHold::new(&config.line, alive.clone());
        let (reader, alive_reader, reader_hold) = (port.clone(), alive.clone(), hold.clone());
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while alive_reader.load(Ordering::Relaxed) {
                // One byte, as PuTTY reads (HANDLE_FLAG_UNITBUFFER in
                // windows/serial.c), then whatever the driver holds already.
                // A 4 KB read relied on the 1 ms interval timeout, and Cisco's
                // USB console driver (the mini-USB port on a 3850) doesn't
                // keep it: the read came back only once 4 KB had arrived. A
                // paste showed a screenful at a time, and its echo pacing,
                // never seeing a line's echo, sent each line on its timeout.
                match reader.read(&mut buf[..1], &alive_reader) {
                    // Nothing, or a read cancelled by a kill: the loop
                    // decides. Never a hangup on Windows (that's an error).
                    Ok(0) => std::thread::sleep(Duration::from_millis(1)),
                    Ok(_) => {
                        let mut n = 1;
                        let queued = reader.queued().min(buf.len() - 1);
                        if queued > 0 {
                            match reader.read(&mut buf[1..1 + queued], &alive_reader) {
                                Ok(more) => n += more,
                                Err(e) if win::was_cancelled(&e) => {}
                                Err(_) => {
                                    let _ = out_tx.send(buf[..n].to_vec());
                                    break;
                                }
                            }
                        }
                        if out_tx.send(buf[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                    Err(e) if win::was_cancelled(&e) => {}
                    Err(_) => break,
                }
            }
            alive_reader.store(false, Ordering::Relaxed);
            drop(reader);
            drop(reader_hold);
        });

        // Its own thread, for the same reason as on Unix: a device's XOFF
        // can hold a write for as long as it likes.
        let (writer_tx, writer_rx) = std_mpsc::channel::<Vec<u8>>();
        let (writer, alive_writer, writer_hold) = (port.clone(), alive.clone(), hold.clone());
        std::thread::spawn(move || {
            // Dropped in reverse order: the handle, then the hold.
            let _hold = writer_hold;
            let writer = writer;
            for data in writer_rx {
                let mut sent = 0;
                while sent < data.len() {
                    if !alive_writer.load(Ordering::Relaxed) {
                        return;
                    }
                    match writer.write(&data[sent..], &alive_writer) {
                        Ok(n) => sent += n,
                        Err(e) if win::was_cancelled(&e) => return,
                        Err(_) => {
                            alive_writer.store(false, Ordering::Relaxed);
                            return;
                        }
                    }
                }
            }
        });

        Ok(Self { port, writer_tx, alive, line: config.line.clone(), _hold: hold })
    }
}

impl Transport for SerialTransport {
    fn set_break(&mut self, on: bool) -> Result<()> {
        #[cfg(not(windows))]
        let res = if on { self.port.set_break() } else { self.port.clear_break() };
        #[cfg(windows)]
        let res = self.port.set_break(on);
        res.map_err(|e| PlinkyError::ProcessError(format!("Serial break failed: {e}")))
    }

    fn reconfigure_serial(&mut self, config: &SerialConfig) -> Result<bool> {
        if !same_line(&self.line, &config.line) {
            return Ok(false);
        }
        let line = self.line.clone();
        let failed = move |e: String| PlinkyError::ProcessError(format!("Failed to change the settings of {line}: {e}"));
        #[cfg(not(windows))]
        {
            use serialport::SerialPort;
            let port = &mut self.port;
            port.set_baud_rate(config.baud)
                .and_then(|_| port.set_data_bits(config.data_bits))
                .and_then(|_| port.set_parity(config.parity))
                .and_then(|_| port.set_stop_bits(config.stop_bits))
                .and_then(|_| port.set_flow_control(config.flow_control))
                .map_err(|e| failed(e.to_string()))?;
        }
        #[cfg(windows)]
        self.port.configure(config).map_err(|e| failed(e.to_string()))?;
        Ok(true)
    }

    fn write(&mut self, data: &[u8]) -> Result<()> {
        if !self.alive.load(Ordering::Relaxed) {
            return Err(PlinkyError::ProcessError("Serial line is closed".into()));
        }
        self.writer_tx
            .send(data.to_vec())
            .map_err(|_| PlinkyError::ProcessError("Serial line is closed".into()))
    }

    fn paste_waits_for_echo(&self) -> bool {
        true
    }

    fn resize(&mut self, _cols: u16, _rows: u16) -> Result<()> {
        // A serial line has no window size to report.
        Ok(())
    }

    fn kill(&mut self) -> Result<()> {
        // The threads notice within their 100 ms timeouts (250 ms waits on
        // Windows); the port itself
        // closes when the transport and both threads' clones are dropped.
        self.alive.store(false, Ordering::Relaxed);
        // Here too, not only on drop: the app's exit kills sessions without
        // dropping them.
        self.restore_line();
        Ok(())
    }

    fn is_alive(&mut self) -> bool {
        self.alive.load(Ordering::Relaxed)
    }
}

impl Drop for SerialTransport {
    /// The reader thread holds its own handle to the device; without this a
    /// transport dropped un-killed would keep the line open.
    fn drop(&mut self) {
        self.alive.store(false, Ordering::Relaxed);
        self.restore_line();
    }
}

impl SerialTransport {
    /// Puts back the line settings changed on open. A killed app (SIGKILL)
    /// leaves low_latency on until the adapter is plugged in again.
    fn restore_line(&mut self) {
        #[cfg(target_os = "linux")]
        if let Some(low_latency) = self.low_latency.take() {
            low_latency.restore(std::os::fd::AsRawFd::as_raw_fd(&self.port));
        }
    }
}

/// USB serial adapters hold what they receive until their buffer fills or a
/// latency timer runs out: 16 ms by default on FTDI's. Every echo waited up
/// to 16 ms, and a prompt split across two USB packets waited twice. Linux's
/// low_latency flag (what `setserial low_latency` sets; no root needed)
/// takes FTDI's timer to 1 ms. PuTTY leaves it alone. Measured on a Cisco
/// C891F at 9600 baud through an FT232R: key to echo 14 -> 7 ms, Enter to
/// prompt 30 -> 15 ms. Lines that don't have the flag (a pty, CDC ACM) just
/// open without it.
#[cfg(target_os = "linux")]
mod linux {
    use std::os::fd::RawFd;

    const ASYNC_LOW_LATENCY: libc::c_int = 1 << 13;

    /// `struct serial_struct` (linux/serial.h).
    #[repr(C)]
    struct SerialStruct {
        kind: libc::c_int,
        line: libc::c_int,
        port: libc::c_uint,
        irq: libc::c_int,
        flags: libc::c_int,
        xmit_fifo_size: libc::c_int,
        custom_divisor: libc::c_int,
        baud_base: libc::c_int,
        close_delay: libc::c_ushort,
        io_type: libc::c_char,
        reserved_char: [libc::c_char; 1],
        hub6: libc::c_int,
        closing_wait: libc::c_ushort,
        closing_wait2: libc::c_ushort,
        iomem_base: *mut libc::c_uchar,
        iomem_reg_shift: libc::c_ushort,
        port_high: libc::c_uint,
        iomap_base: libc::c_ulong,
    }

    fn get(fd: RawFd) -> Option<SerialStruct> {
        let mut ss: SerialStruct = unsafe { std::mem::zeroed() };
        (unsafe { libc::ioctl(fd, libc::TIOCGSERIAL as _, &mut ss) } == 0).then_some(ss)
    }

    fn set_flag(fd: RawFd, on: bool) -> bool {
        let Some(mut ss) = get(fd) else { return false };
        ss.flags = if on { ss.flags | ASYNC_LOW_LATENCY } else { ss.flags & !ASYNC_LOW_LATENCY };
        unsafe { libc::ioctl(fd, libc::TIOCSSERIAL as _, &ss) == 0 }
    }

    /// The flag was turned on here, and is turned off again on close.
    #[derive(Debug)]
    pub struct LowLatency;

    impl LowLatency {
        /// Turns the flag on, if the line has it and it is off.
        pub fn set(fd: RawFd) -> Option<Self> {
            let ss = get(fd)?;
            if ss.flags & ASYNC_LOW_LATENCY != 0 {
                return None;
            }
            set_flag(fd, true).then_some(Self)
        }

        pub fn restore(self, fd: RawFd) {
            // An adapter already unplugged has nothing to restore.
            set_flag(fd, false);
        }
    }

    #[cfg(test)]
    pub fn is_set(fd: RawFd) -> Option<bool> {
        get(fd).map(|ss| ss.flags & ASYNC_LOW_LATENCY != 0)
    }
}

/// A serial device found on this machine, for the session editor's picker.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct DetectedSerialPort {
    pub port_name: String,
    pub display_name: String,
    pub is_usb: bool,
    pub manufacturer: Option<String>,
    pub product: Option<String>,
}

/// Lists the serial devices present right now, USB adapters first. Uses the
/// `serialport` crate's own scan: sysfs on Linux (no libudev needed), the
/// device installer's friendly names on Windows, IOKit on macOS.
pub fn detect_serial_ports() -> Vec<DetectedSerialPort> {
    // serialport's sysfs scan panics if /sys/class/tty is missing (some
    // containers); an empty list is the right answer there.
    #[cfg(target_os = "linux")]
    if !std::path::Path::new("/sys/class/tty").is_dir() {
        return Vec::new();
    }
    let found = serialport::available_ports().unwrap_or_default();
    let mut ports: Vec<DetectedSerialPort> = found
        .into_iter()
        .filter(|p| !is_phantom_uart(std::path::Path::new("/sys/class/tty"), &p.port_name))
        .map(|p| {
            let (is_usb, manufacturer, product, kind) = match p.port_type {
                serialport::SerialPortType::UsbPort(info) => (true, info.manufacturer, info.product, "USB serial"),
                serialport::SerialPortType::BluetoothPort => (false, None, None, "Bluetooth serial"),
                _ => (false, None, None, "Serial port"),
            };
            let label = match (&manufacturer, &product) {
                (Some(m), Some(pr)) if pr.contains(m.as_str()) => Some(pr.clone()),
                (Some(m), Some(pr)) => Some(format!("{m} {pr}")),
                (None, Some(pr)) => Some(pr.clone()),
                (Some(m), None) => Some(m.clone()),
                (None, None) => None,
            };
            DetectedSerialPort {
                display_name: format!("{} ({})", p.port_name, label.as_deref().unwrap_or(kind)),
                port_name: p.port_name,
                is_usb,
                manufacturer,
                product,
            }
        })
        .collect();
    ports.sort_by(|a, b| b.is_usb.cmp(&a.is_usb).then_with(|| a.port_name.cmp(&b.port_name)));
    ports
}

/// Linux registers ttyS0-ttyS31 whether or not a UART is behind them; the
/// kernel reports UART type 0 (PORT_UNKNOWN) for the empty ones. Listing
/// them would bury the real ports under 31 dead entries.
fn is_phantom_uart(sys_class_tty: &std::path::Path, port_name: &str) -> bool {
    let Some(name) = port_name.strip_prefix("/dev/") else { return false };
    match std::fs::read_to_string(sys_class_tty.join(name).join("type")) {
        Ok(t) => t.trim() == "0",
        Err(_) => false,
    }
}

/// A COM port opened for overlapped I/O, set up the way PuTTY sets it up
/// (windows/winser.c), so a session behaves as it does there.
#[cfg(windows)]
mod win {
    use std::io;
    use std::ptr;
    use std::sync::atomic::{AtomicBool, Ordering};

    use serialport::{DataBits, FlowControl, Parity, StopBits};
    use windows_sys::Win32::Devices::Communication::{
        ClearCommBreak, ClearCommError, GetCommState, SetCommBreak, SetCommState, SetCommTimeouts, COMMTIMEOUTS,
        COMSTAT, DCB,
    };
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_IO_PENDING, ERROR_OPERATION_ABORTED, GENERIC_READ, GENERIC_WRITE,
        HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
    };
    use windows_sys::Win32::Storage::FileSystem::{CreateFileW, ReadFile, WriteFile, FILE_FLAG_OVERLAPPED, OPEN_EXISTING};
    use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
    use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

    use super::SerialConfig;

    /// How long a waiting read or write sleeps before checking whether the
    /// session was closed.
    const KILL_CHECK_MS: u32 = 250;

    // DCB's bitfield (winbase.h order).
    const F_BINARY: u32 = 1 << 0;
    const F_PARITY: u32 = 1 << 1;
    const F_OUTX_CTS_FLOW: u32 = 1 << 2;
    const F_OUTX_DSR_FLOW: u32 = 1 << 3;
    const F_DTR_CONTROL: u32 = 0b11 << 4;
    const F_DSR_SENSITIVITY: u32 = 1 << 6;
    const F_TX_CONTINUE_ON_XOFF: u32 = 1 << 7;
    const F_OUTX: u32 = 1 << 8;
    const F_INX: u32 = 1 << 9;
    const F_ERROR_CHAR: u32 = 1 << 10;
    const F_NULL: u32 = 1 << 11;
    const F_RTS_CONTROL: u32 = 0b11 << 12;
    const F_ABORT_ON_ERROR: u32 = 1 << 14;
    const DTR_CONTROL_ENABLE: u32 = 1 << 4;
    const RTS_CONTROL_ENABLE: u32 = 1 << 12;
    const RTS_CONTROL_HANDSHAKE: u32 = 2 << 12;

    pub struct ComPort {
        handle: HANDLE,
    }

    // Overlapped calls from several threads on one handle are what it is
    // for; each call has its own OVERLAPPED and event.
    unsafe impl Send for ComPort {}
    unsafe impl Sync for ComPort {}

    impl Drop for ComPort {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.handle) };
        }
    }

    pub fn was_cancelled(e: &io::Error) -> bool {
        e.raw_os_error() == Some(ERROR_OPERATION_ABORTED as i32)
    }

    struct Event(HANDLE);

    impl Event {
        fn new() -> io::Result<Self> {
            let h = unsafe { CreateEventW(ptr::null(), 1, 0, ptr::null()) };
            if h == 0 { Err(io::Error::last_os_error()) } else { Ok(Self(h)) }
        }
    }

    impl Drop for Event {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.0) };
        }
    }

    impl ComPort {
        pub fn open(config: &SerialConfig) -> io::Result<Self> {
            let path = if config.line.starts_with('\\') { config.line.clone() } else { format!(r"\\.\{}", config.line) };
            let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
            let handle = unsafe {
                CreateFileW(
                    wide.as_ptr(),
                    GENERIC_READ | GENERIC_WRITE,
                    0,
                    ptr::null(),
                    OPEN_EXISTING,
                    FILE_FLAG_OVERLAPPED,
                    0,
                )
            };
            if handle == INVALID_HANDLE_VALUE {
                return Err(io::Error::last_os_error());
            }
            let port = Self::from_handle(handle);
            port.configure(config)?;
            Ok(port)
        }

        /// Takes ownership of a handle opened with FILE_FLAG_OVERLAPPED.
        pub(super) fn from_handle(handle: HANDLE) -> Self {
            Self { handle }
        }

        /// Also changes an open line's settings: PuTTY's serial_reconfig
        /// sets the DCB on the open handle the same way.
        pub fn configure(&self, config: &SerialConfig) -> io::Result<()> {
            let mut dcb: DCB = unsafe { std::mem::zeroed() };
            dcb.DCBlength = std::mem::size_of::<DCB>() as u32;
            if unsafe { GetCommState(self.handle, &mut dcb) } == 0 {
                return Err(io::Error::last_os_error());
            }
            // PuTTY's boilerplate: DTR and RTS raised, no flow control, no
            // byte rewriting, errors don't stop the line.
            let mut f = dcb._bitfield;
            f &= !(F_DTR_CONTROL | F_DSR_SENSITIVITY | F_TX_CONTINUE_ON_XOFF | F_OUTX | F_INX | F_ERROR_CHAR
                | F_NULL | F_RTS_CONTROL | F_ABORT_ON_ERROR | F_OUTX_CTS_FLOW | F_OUTX_DSR_FLOW | F_PARITY);
            f |= F_BINARY | DTR_CONTROL_ENABLE | RTS_CONTROL_ENABLE;
            if config.parity != Parity::None {
                f |= F_PARITY;
            }
            match config.flow_control {
                FlowControl::None => {}
                FlowControl::Software => f |= F_OUTX | F_INX,
                FlowControl::Hardware => f = (f & !F_RTS_CONTROL) | RTS_CONTROL_HANDSHAKE | F_OUTX_CTS_FLOW,
            }
            dcb._bitfield = f;
            dcb.BaudRate = config.baud;
            dcb.ByteSize = match config.data_bits {
                DataBits::Five => 5,
                DataBits::Six => 6,
                DataBits::Seven => 7,
                DataBits::Eight => 8,
            };
            dcb.Parity = match config.parity {
                Parity::None => 0,
                Parity::Odd => 1,
                Parity::Even => 2,
            };
            dcb.StopBits = match config.stop_bits {
                StopBits::One => 0,
                StopBits::Two => 2,
            };
            dcb.XonChar = 0x11;
            dcb.XoffChar = 0x13;
            if unsafe { SetCommState(self.handle, &dcb) } == 0 {
                return Err(io::Error::last_os_error());
            }
            // PuTTY's timeouts: a read waits for the first byte, then returns
            // once the line has been quiet for 1 ms. Writes never time out.
            let timeouts = COMMTIMEOUTS {
                ReadIntervalTimeout: 1,
                ReadTotalTimeoutMultiplier: 0,
                ReadTotalTimeoutConstant: 0,
                WriteTotalTimeoutMultiplier: 0,
                WriteTotalTimeoutConstant: 0,
            };
            if unsafe { SetCommTimeouts(self.handle, &timeouts) } == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        }

        pub fn set_break(&self, on: bool) -> io::Result<()> {
            let ok = unsafe { if on { SetCommBreak(self.handle) } else { ClearCommBreak(self.handle) } };
            if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
        }

        /// Waits for at least one byte. Gives up (as cancelled) once `alive`
        /// is cleared.
        pub fn read(&self, buf: &mut [u8], alive: &AtomicBool) -> io::Result<usize> {
            let len = buf.len().min(u32::MAX as usize) as u32;
            let ptr = buf.as_mut_ptr();
            self.overlapped(alive, |ov| unsafe { ReadFile(self.handle, ptr, len, ptr::null_mut(), ov) })
        }

        /// Bytes received and not read yet. 0 where the handle can't say (a
        /// pipe standing in for a COM port): reads then go a byte at a time.
        pub fn queued(&self) -> usize {
            let mut errors = 0u32;
            let mut stat: COMSTAT = unsafe { std::mem::zeroed() };
            if unsafe { ClearCommError(self.handle, &mut errors, &mut stat) } == 0 {
                return 0;
            }
            stat.cbInQue as usize
        }

        /// Writes some of `buf`; waits as long as the device holds the line
        /// (XOFF, CTS), until `alive` is cleared.
        pub fn write(&self, buf: &[u8], alive: &AtomicBool) -> io::Result<usize> {
            let len = buf.len().min(u32::MAX as usize) as u32;
            let ptr = buf.as_ptr();
            self.overlapped(alive, |ov| unsafe { WriteFile(self.handle, ptr, len, ptr::null_mut(), ov) })
        }

        fn overlapped(&self, alive: &AtomicBool, start: impl FnOnce(*mut OVERLAPPED) -> i32) -> io::Result<usize> {
            let event = Event::new()?;
            let mut ov: OVERLAPPED = unsafe { std::mem::zeroed() };
            ov.hEvent = event.0;
            if start(&mut ov) == 0 {
                let err = unsafe { GetLastError() };
                if err != ERROR_IO_PENDING {
                    return Err(io::Error::from_raw_os_error(err as i32));
                }
                // Pending. The buffer and `ov` must outlive the call, so a
                // kill cancels it and still waits for it to finish below.
                while unsafe { WaitForSingleObject(event.0, KILL_CHECK_MS) } != WAIT_OBJECT_0 {
                    if !alive.load(Ordering::Relaxed) {
                        unsafe { CancelIoEx(self.handle, &ov) };
                        break;
                    }
                }
            }
            let mut n = 0u32;
            if unsafe { GetOverlappedResult(self.handle, &ov, &mut n, 1) } == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(n as usize)
        }
    }

    /// No COM port on a CI runner: a named pipe stands in. Windows applies
    /// the same rule to both: synchronous calls on one file object run one
    /// at a time, overlapped calls don't wait for each other.
    #[cfg(test)]
    mod tests {
        use super::*;
        use std::sync::atomic::AtomicBool;
        use std::sync::Arc;
        use std::time::{Duration, Instant};
        use windows_sys::Win32::Foundation::{DuplicateHandle, DUPLICATE_SAME_ACCESS};
        use windows_sys::Win32::Storage::FileSystem::PIPE_ACCESS_DUPLEX;
        use windows_sys::Win32::System::Pipes::{ConnectNamedPipe, CreateNamedPipeW, PIPE_TYPE_BYTE, PIPE_WAIT};
        use windows_sys::Win32::System::Threading::GetCurrentProcess;

        struct Owned(HANDLE);
        unsafe impl Send for Owned {}
        unsafe impl Sync for Owned {}
        impl Drop for Owned {
            fn drop(&mut self) {
                unsafe { CloseHandle(self.0) };
            }
        }

        /// A pipe: the "device" end (synchronous) and the session's end.
        fn pipe(name: &str, overlapped: bool) -> (Owned, HANDLE) {
            let wide: Vec<u16> = format!(r"\\.\pipe\plinky-test-{name}-{}", std::process::id())
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let server = unsafe {
                CreateNamedPipeW(wide.as_ptr(), PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_WAIT, 1, 4096, 4096, 0, ptr::null())
            };
            assert_ne!(server, INVALID_HANDLE_VALUE, "{}", io::Error::last_os_error());
            let flags = if overlapped { FILE_FLAG_OVERLAPPED } else { 0 };
            let client = unsafe {
                CreateFileW(wide.as_ptr(), GENERIC_READ | GENERIC_WRITE, 0, ptr::null(), OPEN_EXISTING, flags, 0)
            };
            assert_ne!(client, INVALID_HANDLE_VALUE, "{}", io::Error::last_os_error());
            unsafe { ConnectNamedPipe(server, ptr::null_mut()) }; // already connected
            (Owned(server), client)
        }

        fn sync_write(h: HANDLE, data: &[u8]) {
            let mut n = 0u32;
            assert_ne!(unsafe { WriteFile(h, data.as_ptr(), data.len() as u32, &mut n, ptr::null_mut()) }, 0);
        }

        fn sync_read(h: HANDLE) -> Vec<u8> {
            let mut buf = [0u8; 64];
            let mut n = 0u32;
            assert_ne!(unsafe { ReadFile(h, buf.as_mut_ptr(), 64, &mut n, ptr::null_mut()) }, 0);
            buf[..n as usize].to_vec()
        }

        #[test]
        fn a_synchronous_handle_holds_a_keystroke_behind_a_waiting_read() {
            // How the serialport crate opened COM ports: one synchronous
            // handle, duplicated for the writer. The cause of the lag, kept
            // so the fix below stays measured against it.
            let (device, client) = pipe("sync", false);
            let reader = Owned(client);
            let mut dup: HANDLE = 0;
            let me = unsafe { GetCurrentProcess() };
            assert_ne!(unsafe { DuplicateHandle(me, reader.0, me, &mut dup, 0, 0, DUPLICATE_SAME_ACCESS) }, 0);
            let writer = Owned(dup);

            let reader = Arc::new(reader);
            let r = reader.clone();
            let read = std::thread::spawn(move || sync_read(r.0));
            std::thread::sleep(Duration::from_millis(100)); // the read is waiting

            let started = Instant::now();
            let w = Arc::new(writer);
            let w2 = w.clone();
            let write = std::thread::spawn(move || sync_write(w2.0, b"a"));
            std::thread::sleep(Duration::from_millis(500));
            assert!(!write.is_finished(), "the key went out while the read waited");

            // Only output from the device frees the line.
            sync_write(device.0, b"#");
            assert_eq!(read.join().unwrap(), b"#");
            write.join().unwrap();
            assert!(started.elapsed() >= Duration::from_millis(500));
            assert_eq!(sync_read(device.0), b"a");
        }

        #[test]
        fn an_overlapped_port_sends_a_keystroke_while_its_read_waits() {
            let (device, client) = pipe("overlapped", true);
            let port = Arc::new(ComPort::from_handle(client));
            let alive = Arc::new(AtomicBool::new(true));

            let (p, a) = (port.clone(), alive.clone());
            let read = std::thread::spawn(move || {
                let mut buf = [0u8; 64];
                let n = p.read(&mut buf, &a).unwrap();
                buf[..n].to_vec()
            });
            std::thread::sleep(Duration::from_millis(100)); // the read is waiting

            let started = Instant::now();
            assert_eq!(port.write(b"a", &alive).unwrap(), 1);
            assert!(started.elapsed() < Duration::from_millis(50), "the key took {:?}", started.elapsed());
            assert_eq!(sync_read(device.0), b"a");

            sync_write(device.0, b"a");
            assert_eq!(read.join().unwrap(), b"a", "the echo");
        }

        #[test]
        fn closing_the_session_ends_a_waiting_read() {
            let (_device, client) = pipe("kill", true);
            let port = Arc::new(ComPort::from_handle(client));
            let alive = Arc::new(AtomicBool::new(true));
            let (p, a) = (port.clone(), alive.clone());
            let read = std::thread::spawn(move || {
                let mut buf = [0u8; 64];
                p.read(&mut buf, &a)
            });
            std::thread::sleep(Duration::from_millis(100));
            let started = Instant::now();
            alive.store(false, Ordering::Relaxed);
            let res = read.join().unwrap();
            assert!(matches!(res, Err(ref e) if was_cancelled(e)), "{res:?}");
            assert!(started.elapsed() < Duration::from_millis(1000));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn com_port_names_match_without_case_or_the_device_prefix() {
        assert!(same_line("/dev/ttyUSB0", " /dev/ttyUSB0"));
        assert!(!same_line("/dev/ttyUSB0", "/dev/ttyUSB1"));
        if cfg!(windows) {
            assert!(same_line("COM3", "com3"));
            assert!(same_line(r"\\.\COM10", "COM10"));
        }
    }

    #[test]
    fn putty_defaults_apply_when_only_the_line_is_set() {
        let cfg = SerialConfig::from_putty_keys(&keys(&[("SerialLine", "/dev/ttyUSB0")])).unwrap();
        assert_eq!(cfg.baud, 9600);
        assert_eq!(cfg.data_bits, DataBits::Eight);
        assert_eq!(cfg.stop_bits, StopBits::One);
        assert_eq!(cfg.parity, Parity::None);
        assert_eq!(cfg.flow_control, FlowControl::Software, "PuTTY defaults to XON/XOFF");
    }

    #[test]
    fn putty_key_encodings_map_correctly() {
        let cfg = SerialConfig::from_putty_keys(&keys(&[
            ("SerialLine", "COM3"),
            ("SerialSpeed", "115200"),
            ("SerialDataBits", "7"),
            ("SerialStopHalfbits", "4"),
            ("SerialParity", "2"),
            ("SerialFlowControl", "2"),
        ]))
        .unwrap();
        assert_eq!(cfg.baud, 115200);
        assert_eq!(cfg.data_bits, DataBits::Seven);
        assert_eq!(cfg.stop_bits, StopBits::Two);
        assert_eq!(cfg.parity, Parity::Even);
        assert_eq!(cfg.flow_control, FlowControl::Hardware);
    }

    #[test]
    fn unsupported_settings_are_refused_not_approximated() {
        for (key, val) in [
            ("SerialParity", "3"),
            ("SerialStopHalfbits", "3"),
            ("SerialFlowControl", "3"),
            ("SerialDataBits", "9"),
            ("SerialSpeed", "fast"),
        ] {
            let res = SerialConfig::from_putty_keys(&keys(&[("SerialLine", "/dev/ttyS0"), (key, val)]));
            assert!(res.is_err(), "{key}={val} must be refused");
        }
    }

    #[test]
    fn missing_line_is_refused() {
        assert!(SerialConfig::from_putty_keys(&BTreeMap::new()).is_err());
    }

    #[test]
    fn detected_ports_have_names_and_list_usb_first() {
        let ports = detect_serial_ports();
        for p in &ports {
            assert!(!p.port_name.is_empty());
            assert!(p.display_name.starts_with(&p.port_name));
        }
        let first_non_usb = ports.iter().position(|p| !p.is_usb).unwrap_or(ports.len());
        assert!(ports[first_non_usb..].iter().all(|p| !p.is_usb), "USB adapters must come first");
    }

    #[test]
    fn phantom_uarts_are_recognised_by_type_zero() {
        let dir = tempfile::tempdir().unwrap();
        for (name, uart_type) in [("ttyS0", "4\n"), ("ttyS1", "0\n")] {
            std::fs::create_dir(dir.path().join(name)).unwrap();
            std::fs::write(dir.path().join(name).join("type"), uart_type).unwrap();
        }
        std::fs::create_dir(dir.path().join("ttyUSB0")).unwrap(); // USB ttys have no type file
        assert!(!is_phantom_uart(dir.path(), "/dev/ttyS0"), "16550A is real");
        assert!(is_phantom_uart(dir.path(), "/dev/ttyS1"), "type 0 is an empty slot");
        assert!(!is_phantom_uart(dir.path(), "/dev/ttyUSB0"));
        assert!(!is_phantom_uart(dir.path(), "COM3"));
    }
}

/// A serial line made of a pty: the session opens its far end as its device,
/// the test plays the console on the near end.
#[cfg(all(test, target_os = "linux"))]
mod line_tests {
    use super::*;
    use crate::session::manager::SessionRegistry;
    use std::collections::VecDeque;
    use std::fs::File;
    use std::os::fd::FromRawFd;
    use std::sync::Mutex;
    use std::time::Instant;

    fn pty() -> (File, String) {
        unsafe {
            let m = libc::posix_openpt(libc::O_RDWR | libc::O_NOCTTY);
            assert!(m >= 0, "{}", std::io::Error::last_os_error());
            assert_eq!(libc::grantpt(m), 0);
            assert_eq!(libc::unlockpt(m), 0);
            let mut name = [0 as libc::c_char; 128];
            assert_eq!(libc::ptsname_r(m, name.as_mut_ptr(), name.len()), 0);
            let path = std::ffi::CStr::from_ptr(name.as_ptr()).to_string_lossy().into_owned();
            (File::from_raw_fd(m), path)
        }
    }

    fn config(line: &str) -> SerialConfig {
        SerialConfig::from_putty_keys(
            &[("SerialLine", line), ("SerialFlowControl", "0")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
        )
        .unwrap()
    }

    #[test]
    fn an_echo_comes_back_as_soon_as_the_console_sends_it() {
        // Nothing between the key and the line, or the line and the session,
        // may wait for a timer, a poll interval or a fuller buffer. A pty
        // has no baud rate: every round trip should take well under 1 ms.
        let (mut console, line) = pty();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut t = SerialTransport::open(&config(&line), tx).expect("a pty opens as a serial line");
        let mut echo = console.try_clone().unwrap();
        std::thread::spawn(move || {
            let mut b = [0u8; 64];
            while let Ok(n @ 1..) = console.read(&mut b) {
                let _ = echo.write_all(&b[..n]);
            }
        });
        let mut took = Vec::new();
        for key in b"show version".iter() {
            let started = Instant::now();
            t.write(&[*key]).unwrap();
            let got = loop {
                match rx.try_recv() {
                    Ok(b) => break b,
                    Err(_) if started.elapsed() > Duration::from_secs(2) => panic!("no echo"),
                    Err(_) => std::thread::yield_now(),
                }
            };
            assert_eq!(got, [*key]);
            took.push(started.elapsed());
        }
        took.sort();
        assert!(took[took.len() / 2] < Duration::from_millis(5), "median round trip {:?}", took[took.len() / 2]);
        assert!(took[took.len() - 1] < Duration::from_millis(50), "slowest round trip {:?}", took[took.len() - 1]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reconnect_opens_the_line_it_just_closed() {
        // Reconnect closes the session and opens the same line at once. The
        // old handle was still open for up to 100 ms, and every Reconnect on
        // a live console failed with the line in use.
        let (_console, line) = pty();
        let registry = crate::session::manager::SessionRegistry::new();
        for _ in 0..5 {
            let (tx, _rx) = mpsc::unbounded_channel();
            registry.create_serial_session("s", "R1", &config(&line), None, tx).expect("the line opens again");
            tokio::time::sleep(Duration::from_millis(20)).await;
            registry.close_session("s").unwrap();
        }
    }

    #[test]
    fn a_line_another_tab_is_using_is_refused_at_once() {
        let (_console, line) = pty();
        let (tx, _rx) = mpsc::unbounded_channel();
        let _open = SerialTransport::open(&config(&line), tx).unwrap();
        let (tx, _rx2) = mpsc::unbounded_channel();
        let started = Instant::now();
        assert!(SerialTransport::open(&config(&line), tx).is_err());
        assert!(started.elapsed() < RELEASE_WAIT / 2, "not waited for");
    }

    #[test]
    fn a_line_without_the_low_latency_flag_still_opens() {
        let (_console, line) = pty();
        let (tx, _rx) = mpsc::unbounded_channel();
        let t = SerialTransport::open(&config(&line), tx).unwrap();
        assert!(t.low_latency.is_none(), "a pty has no such flag");
    }

    #[test]
    fn saved_settings_change_the_open_line_and_another_line_asks_for_a_reconnect() {
        use serialport::SerialPort;
        // PuTTY's Change Settings on a running serial session: the line
        // stays open and takes the new speed and format. Saving used to
        // change only the saved session.
        let (_console, line) = pty();
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut t = SerialTransport::open(&config(&line), tx).unwrap();
        let changed = SerialConfig { baud: 115200, data_bits: DataBits::Seven, parity: Parity::Even, ..config(&line) };
        assert!(t.reconfigure_serial(&changed).unwrap(), "same line: changed in place");
        // A pty keeps the speed it is given; its data bits and parity it
        // always reports as 8N (the kernel's pty driver sets them).
        assert_eq!(t.port.baud_rate().unwrap(), 115200);
        assert!(t.is_alive(), "the line stays open");
        let elsewhere = SerialConfig { line: "/dev/ttyUSB7".into(), ..changed };
        assert!(!t.reconfigure_serial(&elsewhere).unwrap(), "another line takes a reconnect");
    }

    /// A router's console: what arrives goes into a small input buffer
    /// (what doesn't fit is lost), is handled at ~1 ms a byte, echoed, and
    /// Enter prints the prompt. With `logging`, a log message goes out as
    /// each line starts to arrive, line feeds and all. Only the first
    /// `echoed` lines are echoed; the rest are taken in silence. Returns the
    /// lines it received.
    fn slow_console(console: File, logging: bool, echoed: usize) -> Arc<Mutex<Vec<String>>> {
        const BUFFER: usize = 64;
        let lines = Arc::new(Mutex::new(Vec::new()));
        let pending = Arc::new(Mutex::new(VecDeque::<u8>::new()));
        let (mut input, mut output) = (console.try_clone().unwrap(), console);
        let mut log = output.try_clone().unwrap();
        let fill = pending.clone();
        std::thread::spawn(move || {
            let mut b = [0u8; 4096];
            let mut line_start = true;
            while let Ok(n @ 1..) = input.read(&mut b) {
                let mut q = fill.lock().unwrap();
                for &c in &b[..n] {
                    if logging && line_start {
                        let _ = log.write_all(b"\r\n*Oct 23 19:40:01: %LINK-3-UPDOWN: Interface Gi7, changed state to up\r\n");
                    }
                    line_start = c == b'\r';
                    if q.len() < BUFFER {
                        q.push_back(c);
                    }
                }
            }
        });
        let seen = lines.clone();
        std::thread::spawn(move || {
            let mut line = String::new();
            loop {
                std::thread::sleep(Duration::from_millis(1));
                let Some(c) = pending.lock().unwrap().pop_front() else { continue };
                let silent = seen.lock().unwrap().len() >= echoed;
                let shown = if c == b'\r' {
                    seen.lock().unwrap().push(std::mem::take(&mut line));
                    b"\r\nR1#".to_vec()
                } else {
                    line.push(c as char);
                    vec![c]
                };
                if silent {
                    continue;
                }
                if output.write_all(&shown).is_err() {
                    return;
                }
            }
        });
        lines
    }

    fn config_text() -> (String, Vec<String>) {
        let lines: Vec<String> = (0..20).map(|i| format!("interface GigabitEthernet0/{i:<2} description e2e")).collect();
        (lines.iter().map(|l| format!("{l}\n")).collect(), lines)
    }

    async fn wait_for(lines: &Mutex<Vec<String>>, n: usize) {
        let started = Instant::now();
        while lines.lock().unwrap().len() < n && started.elapsed() < Duration::from_secs(10) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_paste_sent_flat_out_overruns_a_slow_console() {
        // What the fix below is measured against: PuTTY sends a paste as
        // fast as the line takes it, and a console that can't keep up drops
        // what it can't hold.
        let (console, line) = pty();
        let got = slow_console(console, false, usize::MAX);
        let registry = SessionRegistry::new();
        let (tx, _rx) = mpsc::unbounded_channel();
        registry.create_serial_session("s", "R1", &config(&line), None, tx).unwrap();
        let (text, _) = config_text();
        registry.write_input("s", text.replace('\n', "\r").as_bytes()).unwrap();
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let got = got.lock().unwrap().clone();
        assert!(got.len() < 20, "every line made it: {got:?}");
        let _ = registry.close_session("s");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_paced_paste_waits_for_each_line_to_be_echoed() {
        let (console, line) = pty();
        let got = slow_console(console, false, usize::MAX);
        let registry = SessionRegistry::new();
        let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
        // Something has to read the session's output, as the page does.
        tokio::spawn(async move { while rx.recv().await.is_some() {} });
        registry.create_serial_session("s", "R1", &config(&line), None, tx).unwrap();
        let (text, want) = config_text();
        let cancel = Arc::new(AtomicBool::new(false));
        let started = Instant::now();
        let sent = registry.paste_paced("s", &text, Duration::ZERO, cancel, |_, _| {}).await.unwrap();
        assert_eq!(sent, 20);
        wait_for(&got, 20).await;
        assert_eq!(*got.lock().unwrap(), want);
        // ~37 bytes a line at 1 ms each: paced by the echo, not by timeouts.
        assert!(started.elapsed() < Duration::from_secs(3), "took {:?}", started.elapsed());
        let _ = registry.close_session("s");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_log_message_during_a_paced_paste_is_not_taken_for_the_echo() {
        // Its line feeds come before the line's echo. Counting any line feed
        // as the echo sent the next line into a full buffer.
        let (console, line) = pty();
        let got = slow_console(console, true, usize::MAX);
        let registry = SessionRegistry::new();
        let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
        tokio::spawn(async move { while rx.recv().await.is_some() {} });
        registry.create_serial_session("s", "R1", &config(&line), None, tx).unwrap();
        let (text, want) = config_text();
        let cancel = Arc::new(AtomicBool::new(false));
        let started = Instant::now();
        registry.paste_paced("s", &text, Duration::ZERO, cancel, |_, _| {}).await.unwrap();
        wait_for(&got, 20).await;
        assert_eq!(*got.lock().unwrap(), want);
        assert!(started.elapsed() < Duration::from_secs(3), "took {:?}", started.elapsed());
        let _ = registry.close_session("s");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_line_that_is_never_echoed_waits_about_as_long_as_an_echoed_one() {
        // Once a paste has seen a few echoes, a line with none (a password,
        // a console that stopped echoing) waits their median, not 1 s.
        let (console, line) = pty();
        let got = slow_console(console, false, 5);
        let registry = SessionRegistry::new();
        let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
        tokio::spawn(async move { while rx.recv().await.is_some() {} });
        registry.create_serial_session("s", "R1", &config(&line), None, tx).unwrap();
        let (text, want) = config_text();
        let cancel = Arc::new(AtomicBool::new(false));
        let started = Instant::now();
        registry.paste_paced("s", &text, Duration::ZERO, cancel, |_, _| {}).await.unwrap();
        // 15 silent lines at ~40 ms each, not 15 s.
        assert!(started.elapsed() < Duration::from_secs(4), "took {:?}", started.elapsed());
        wait_for(&got, 20).await;
        assert_eq!(*got.lock().unwrap(), want);
        let _ = registry.close_session("s");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_paced_paste_to_a_console_that_echoes_nothing_still_goes() {
        let (mut console, line) = pty();
        let got = Arc::new(Mutex::new(Vec::<u8>::new()));
        let into = got.clone();
        std::thread::spawn(move || {
            let mut b = [0u8; 4096];
            while let Ok(n @ 1..) = console.read(&mut b) {
                into.lock().unwrap().extend_from_slice(&b[..n]);
            }
        });
        let registry = SessionRegistry::new();
        let (tx, _rx) = mpsc::unbounded_channel();
        registry.create_serial_session("s", "R1", &config(&line), None, tx).unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let started = Instant::now();
        let sent = registry.paste_paced("s", "a\nb\nc", Duration::ZERO, cancel, |_, _| {}).await.unwrap();
        assert_eq!(sent, 3);
        // Two lines waited out their echo timeouts (~1 s each).
        assert!(started.elapsed() >= Duration::from_millis(1900), "took {:?}", started.elapsed());
        assert!(started.elapsed() < Duration::from_secs(4), "took {:?}", started.elapsed());
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(*got.lock().unwrap(), b"a\rb\rc");
        let _ = registry.close_session("s");
    }

    /// On a real USB adapter: THYRION_TEST_SERIAL=/dev/ttyUSB0 cargo test
    /// -p plinky-core -- --ignored low_latency. FTDI's take the flag; others
    /// may not have it.
    #[test]
    #[ignore = "needs a USB serial adapter (THYRION_TEST_SERIAL)"]
    fn low_latency_is_on_while_the_line_is_open_and_put_back_after() {
        let line = std::env::var("THYRION_TEST_SERIAL").expect("THYRION_TEST_SERIAL");
        let check = |line: &str| {
            let f = std::fs::OpenOptions::new().read(true).write(true).open(line).unwrap();
            linux::is_set(std::os::fd::AsRawFd::as_raw_fd(&f))
        };
        assert_eq!(check(&line), Some(false), "the adapter starts without it");
        let (tx, _rx) = mpsc::unbounded_channel();
        let t = SerialTransport::open(&config(&line), tx).unwrap();
        assert!(t.low_latency.is_some());
        assert_eq!(linux::is_set(std::os::fd::AsRawFd::as_raw_fd(&t.port)), Some(true));
        drop(t);
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(check(&line), Some(false), "put back on close");
        // The app's exit kills sessions without dropping them.
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut t = SerialTransport::open(&config(&line), tx).unwrap();
        t.kill().unwrap();
        assert_eq!(check(&line), Some(false), "put back on kill");
        drop(t);
    }
}
