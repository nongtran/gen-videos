export interface PenStroke {
  id: string;
  gid: string;
  points: Array<[number, number]>;
  color: string;
  width: number;
  start: number;
  end: number;
}

export class SerialPenQueue {
  cursor: number;
  strokes: PenStroke[];
  drags: Array<Record<string, unknown>>;
  constructor(startSec?: number);
  pause(sec: number): void;
  addStroke(
    points: Array<[number, number]>,
    opts?: { gid?: string; color?: string; width?: number; duration?: number; lift?: number },
  ): PenStroke | null;
  verifyNoOverlap(): { ok: boolean; peakSimultaneousWriting: number; dragOverlap: boolean };
}
