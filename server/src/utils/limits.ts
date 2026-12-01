/** Hard limits that keep any one server, user or message from growing without bound. */
export const LIMITS = {
  SERVERS_PER_USER: 100,
  CHANNELS_PER_SERVER: 500,
  ROLES_PER_SERVER: 250,
  PINS_PER_CHANNEL: 50,
  REACTIONS_PER_MESSAGE: 20,
  /** Unread badges stop counting here (the UI shows 99+). */
  UNREAD_COUNT_CAP: 100,
} as const;
