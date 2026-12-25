/**
 * Server-only data access layer for run outputs.
 */
import 'server-only';
import { listRuns } from './storage';

/**
 * Get list of all runs, sorted newest-first
 */
export async function getRuns(): Promise<string[]> {
  try {
    return await listRuns();
  } catch (error) {
    console.error('Error listing runs:', error);
    return [];
  }
}
