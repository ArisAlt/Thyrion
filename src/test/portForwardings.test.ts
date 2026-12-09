import { describe, it, expect } from 'vitest';
import {
  parsePortForwardings, serializePortForwardings, serializeDisabledForwardings, keptPortForwardings,
} from '../services/backend/putty';

describe('PuTTY port forwardings', () => {
  it('reads and writes back the forms PuTTY saves', () => {
    const raw = 'L8080=10.0.0.5:80,L127.0.0.1:3389=host:3389,4R2222=localhost:22,D1080,6D[::1]:1081,L9000=[fe80::1]:9000';
    const tunnels = parsePortForwardings(raw, 'r1');
    expect(tunnels.map(t => [t.type, t.listenAddress ?? '', t.srcPort, t.destHost ?? '', t.destPort ?? 0, t.family ?? ''])).toEqual([
      ['Local', '', 8080, '10.0.0.5', 80, ''],
      ['Local', '127.0.0.1', 3389, 'host', 3389, ''],
      ['Remote', '', 2222, 'localhost', 22, '4'],
      ['Dynamic', '', 1080, '', 0, ''],
      ['Dynamic', '[::1]', 1081, '', 0, '6'],
      ['Local', '', 9000, '[fe80::1]', 9000, ''],
    ]);
    expect(serializePortForwardings(tunnels)).toBe(raw);
  });

  it('keeps a switched-off tunnel apart instead of deleting it', () => {
    const tunnels = parsePortForwardings('L8080=a:80,D1080', 'r1')
      .map(t => (t.type === 'Dynamic' ? { ...t, active: false } : t));
    expect(serializePortForwardings(tunnels)).toBe('L8080=a:80');
    const off = serializeDisabledForwardings(tunnels);
    expect(off).toBe('D1080');
    const back = parsePortForwardings('L8080=a:80', 'r1', off);
    expect(back.map(t => [t.type, t.active])).toEqual([['Local', true], ['Dynamic', false]]);
  });

  it('writes back items it cannot read, as they were', () => {
    const raw = 'L8080=a:80,Xweird,Lnotaport=a:1';
    expect(parsePortForwardings(raw, 'r1')).toHaveLength(1);
    const kept = keptPortForwardings(raw);
    expect(kept).toEqual(['Xweird', 'Lnotaport=a:1']);
    expect(serializePortForwardings(parsePortForwardings(raw, 'r1'), kept)).toBe(raw);
  });
});
