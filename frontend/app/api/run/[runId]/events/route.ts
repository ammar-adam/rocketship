import { NextRequest } from 'next/server';
import { readArtifact, exists } from '@/src/lib/storage';
import { useBackend, backendGet, backendLogTail } from '@/src/lib/backend';

// Nothing more happens to a run in these stages until the user starts another one.
const COMPLETED_STAGES = ['done', 'debate_ready', 'error', 'optimize_ready'];

const POLL_MS = 1000;

interface StatusData {
  runId: string;
  stage: string;
  progress: {
    done: number;
    total: number;
    current: string | null;
    message: string;
  };
  updatedAt: string;
  errors: string[];
}

function getDefaultStatus(runId: string): StatusData {
  return {
    runId,
    stage: 'setup',
    progress: { done: 0, total: 0, current: null, message: 'Initializing...' },
    updatedAt: new Date().toISOString(),
    errors: []
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> }
) {
  const { runId } = await params;
  const isBackendMode = useBackend();

  const encoder = new TextEncoder();
  let logOffset = 0; // bytes in backend mode, characters in legacy mode
  let lastStatusContent = '';
  let pollId: ReturnType<typeof setTimeout> | null = null;
  let heartbeatId: ReturnType<typeof setInterval> | null = null;
  let closingTimeout: ReturnType<typeof setTimeout> | null = null;
  let isClosed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (type: string, data: unknown) => {
        if (isClosed) return;
        try {
          const payload = JSON.stringify({ type, data });
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        } catch {
          // Stream might be closed
        }
      };

      const cleanup = () => {
        isClosed = true;
        if (pollId) clearTimeout(pollId);
        if (heartbeatId) clearInterval(heartbeatId);
        if (closingTimeout) clearTimeout(closingTimeout);
      };

      // ========================================================================
      // Status reader - proxies to backend when PY_BACKEND_URL is set
      // ========================================================================
      const readStatus = async (): Promise<StatusData> => {
        try {
          if (isBackendMode) {
            // Proxy to Python backend
            const result = await backendGet<StatusData>(`/run/${runId}/status`);
            if (result.ok && result.data) {
              return result.data;
            }
          } else {
            // Legacy: local filesystem
            if (await exists(runId, 'status.json')) {
              const content = await readArtifact(runId, 'status.json');
              return JSON.parse(content);
            }
          }
        } catch (e) {
          console.error('Error reading status:', e);
        }
        return getDefaultStatus(runId);
      };

      // ========================================================================
      // Logs reader - proxies to backend when PY_BACKEND_URL is set
      // ========================================================================
      const readNewLogs = async (): Promise<string[]> => {
        try {
          if (isBackendMode) {
            const tail = await backendLogTail(runId, logOffset);
            logOffset = tail.offset;
            return tail.lines;
          } else {
            // Legacy: local filesystem
            if (await exists(runId, 'logs.txt')) {
              const content = await readArtifact(runId, 'logs.txt');
              const newLines = content.slice(logOffset).split('\n').filter(l => l.trim());
              logOffset = content.length;
              return newLines;
            }
          }
        } catch (e) {
          console.error('Error reading logs:', e);
        }
        return [];
      };

      // Send initial status
      const initialStatus = await readStatus();
      lastStatusContent = JSON.stringify(initialStatus);
      sendEvent('status', initialStatus);

      for (const line of (await readNewLogs()).slice(-20)) {
        sendEvent('log', line);
      }

      // Leave the stream open briefly so the last log lines still get out.
      const closeIfCompleted = (stage: string) => {
        if (isClosed || closingTimeout || !COMPLETED_STAGES.includes(stage)) return;
        closingTimeout = setTimeout(() => {
          cleanup();
          try {
            controller.close();
          } catch {
            // Already closed
          }
        }, 3000);
      };
      closeIfCompleted(initialStatus.stage);

      // Each poll schedules the next, so a slow backend never has two in flight.
      const poll = async () => {
        if (isClosed) return;
        const status = await readStatus();
        const statusContent = JSON.stringify(status);
        if (statusContent !== lastStatusContent) {
          lastStatusContent = statusContent;
          sendEvent('status', status);
          closeIfCompleted(status.stage);
        }
        for (const line of await readNewLogs()) {
          sendEvent('log', line);
        }
        if (!isClosed) pollId = setTimeout(poll, POLL_MS);
      };
      pollId = setTimeout(poll, POLL_MS);

      // Heartbeat every 2 seconds so UI knows connection is alive
      heartbeatId = setInterval(() => {
        if (isClosed) return;
        try {
          const pingPayload = JSON.stringify({ type: 'ping', data: { ts: Date.now() } });
          controller.enqueue(encoder.encode(`data: ${pingPayload}\n\n`));
        } catch {
          // Stream closed
        }
      }, 2000);
    },

    cancel() {
      isClosed = true;
      if (pollId) clearTimeout(pollId);
      if (heartbeatId) clearInterval(heartbeatId);
      if (closingTimeout) clearTimeout(closingTimeout);
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
