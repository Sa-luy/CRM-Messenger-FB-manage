import { useStore } from '../store/store';
import { Avatar, STATUS_COLOR, STATUS_LABEL } from '../util';
import type { AgentStatus } from '../types';

/**
 * spec: FR-6.14 — a staff member's avatar: their own profile picture when they set one, else the letter avatar.
 * Looks the picture up by id in the staff list so every page shows the same, current photo.
 */
export function StaffAvatar({ id, name, size = 32, status }: { id?: string | null; name?: string | null; size?: number; status?: AgentStatus }) {
  const u = useStore((s) => (id ? s.users.find((x) => x.id === id) : undefined));
  return (
    <span className="staff-av" style={{ width: size, height: size }}>
      <Avatar name={u?.name ?? name} url={u?.avatarUrl ?? null} size={size} />
      {status && <i className="staff-dot" style={{ background: STATUS_COLOR[status] }} title={STATUS_LABEL[status]} />}
    </span>
  );
}

/** Small avatar + name inline (who handles a chat, report rows…). */
export function StaffName({ id, name, size = 20, bold }: { id?: string | null; name: string; size?: number; bold?: boolean }) {
  return <span className="staff-name"><StaffAvatar id={id} name={name} size={size} />{bold ? <b>{name}</b> : <span>{name}</span>}</span>;
}
