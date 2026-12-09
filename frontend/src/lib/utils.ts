import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function matchesAssignedRoom(
  assignedRoom: string | null | undefined,
  room: { room_number: string; block?: string | null }
): boolean {
  if (!assignedRoom) return false;
  const normalized = assignedRoom.trim();
  const roomNum = room.room_number.trim();
  if (normalized === roomNum) return true;
  if (room.block) {
    return normalized === `Room ${roomNum} (${room.block})`;
  }
  return normalized.startsWith(`Room ${roomNum} (`) || normalized === `Room ${roomNum}`;
}
