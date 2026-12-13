import net from 'node:net';

const elapsed = (start) => Math.round(performance.now() - start);

export async function checkHttp(svc) {
  const start = performance.now();
  try {
    const res = await fetch(svc.url, {
      method: svc.method || 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'panel-servicios/2.0 (health-check)' },
      signal: AbortSignal.timeout(svc.timeoutMs),
    });
    const latency = elapsed(start);
    const expected = svc.expectedStatus ? svc.expectedStatus.split(',').map((s) => Number(s.trim())) : null;
    const statusOk = expected ? expected.includes(res.status) : res.ok;

    if (statusOk && svc.keyword) {
      const body = await res.text();
      if (!body.includes(svc.keyword)) {
        return { status: 'down', latency, message: `HTTP ${res.status}, no contiene "${svc.keyword}"` };
      }
    } else {
      await res.body?.cancel();
    }
    return { status: statusOk ? 'up' : 'down', latency, message: `HTTP ${res.status}` };
  } catch (err) {
    const message = err.name === 'TimeoutError' ? `Timeout (${svc.timeoutMs} ms)` : err.cause?.code || err.message;
    return { status: 'down', latency: null, message };
  }
}

export function checkTcp(svc) {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = net.connect({ host: svc.host, port: svc.port });
    socket.setTimeout(svc.timeoutMs);
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.once('connect', () => done({ status: 'up', latency: elapsed(start), message: `Puerto ${svc.port} abierto` }));
    socket.once('timeout', () => done({ status: 'down', latency: null, message: `Timeout (${svc.timeoutMs} ms)` }));
    socket.once('error', (err) => done({ status: 'down', latency: null, message: err.code || err.message }));
  });
}

export function checkHeartbeat(svc) {
  if (!svc.lastBeatAt) return { status: 'pending', latency: null, message: 'Aún no ha reportado' };
  const silence = Math.round((Date.now() - svc.lastBeatAt) / 1000);
  return silence > svc.maxSilenceSeconds
    ? { status: 'down', latency: null, message: `Sin reporte hace ${silence}s (máx. ${svc.maxSilenceSeconds}s)` }
    : { status: 'up', latency: null, message: `Último reporte hace ${silence}s` };
}

export function runCheck(svc) {
  if (svc.type === 'http') return checkHttp(svc);
  if (svc.type === 'tcp') return checkTcp(svc);
  return Promise.resolve(checkHeartbeat(svc));
}
