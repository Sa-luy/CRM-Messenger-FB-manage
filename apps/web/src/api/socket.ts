import { io, Socket } from 'socket.io-client';
import { auth } from './client';

let socket: Socket | null = null;

export function connectSocket(): Socket {
  if (socket) return socket;
  socket = io('/inbox', { auth: { token: auth.token }, transports: ['websocket'] });
  return socket;
}

export function getSocket() { return socket; }

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}
