import type { AskCitationsData } from '@concord/contracts';

export type AskEvent =
  | { type: 'text'; delta: string }
  | { type: 'citations'; data: AskCitationsData }
  | { type: 'error'; message: string };

/**
 * Reads the AI SDK UI message stream `POST /v1/ask` sends (server-sent events, one JSON object per
 * `data:` line): `text-delta` parts carry the answer, one `data-citations` part follows with the
 * verified flag and the links. Anything else is ignored.
 */
export async function* readAskStream(res: Response): AsyncGenerator<AskEvent> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const parse = (line: string): AskEvent | null => {
    const m = /^data:\s*(.*)$/.exec(line);
    if (!m || m[1] === '[DONE]' || !m[1]) return null;
    try {
      const j = JSON.parse(m[1]) as {
        type?: string;
        delta?: string;
        data?: unknown;
        errorText?: string;
      };
      if (j.type === 'text-delta' && typeof j.delta === 'string')
        return { type: 'text', delta: j.delta };
      if (j.type === 'data-citations' && j.data)
        return { type: 'citations', data: j.data as AskCitationsData };
      if (j.type === 'error')
        return { type: 'error', message: j.errorText ?? 'The answer failed.' };
    } catch {
      // not one of ours
    }
    return null;
  };
  for (;;) {
    const { done, value } = await reader.read();
    buf += dec.decode(value, { stream: !done });
    const lines = buf.split(/\r?\n/);
    buf = done ? '' : (lines.pop() ?? '');
    for (const l of lines) {
      const e = parse(l);
      if (e) yield e;
    }
    if (done) break;
  }
  const last = parse(buf);
  if (last) yield last;
}
