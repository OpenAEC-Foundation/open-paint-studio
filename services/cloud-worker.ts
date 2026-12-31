/**
 * One tool call of the API service (services/cloud.ts) in its own worker thread: the work can be stopped when it
 * takes too long, and its memory is capped. Receives `{ name, args }` as workerData and posts back one
 * {@link WorkerReply}.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { ApiError, runCloudTool, type CloudToolResult } from './cloud-tools.js';

/** The answer of the worker. An error that is not an ApiError crosses as `null`: its text can hold paths or input. */
export type WorkerReply =
  | { result: CloudToolResult }
  | { error: { status: number; code: string; melding: string; remedie?: string } | null };

const { name, args } = workerData as { name: string; args: unknown };
let reply: WorkerReply;
try {
  reply = { result: await runCloudTool(name, args) };
} catch (error) {
  reply = { error: error instanceof ApiError ? { status: error.status, code: error.code, melding: error.message, remedie: error.remedie } : null };
}
try { parentPort!.postMessage(reply); } catch { parentPort!.postMessage({ error: null } satisfies WorkerReply); }
