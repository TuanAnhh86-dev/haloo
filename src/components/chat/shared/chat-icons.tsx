import type { ReactNode } from "react";

export type IconName =
  | "chat"
  | "search"
  | "compose"
  | "plus"
  | "mic"
  | "image"
  | "folder"
  | "sticker"
  | "smile"
  | "send"
  | "download"
  | "copy"
  | "more"
  | "pin"
  | "forward"
  | "reply"
  | "check"
  | "back"
  | "sidebar"
  | "down"
  | "account"
  | "switch-account"
  | "settings"
  | "lock"
  | "sync"
  | "database"
  | "appearance"
  | "bell"
  | "phone"
  | "sliders"
  | "shield"
  | "users"
  | "camera"
  | "logout";

const icons: Record<IconName, ReactNode> = {
  chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
  compose: <><path d="M13 5H5v14h14v-8" /><path d="m11 13 8.5-8.5a2.1 2.1 0 0 1 3 3L14 16l-4 1 1-4Z" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9" r="1.5" /><path d="m21 15-5-5L5 20" /></>,
  folder: <><path d="M3 7.5a2.5 2.5 0 0 1 2.5-2.5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-10Z" /><path d="M3 10h18" /></>,
  sticker: <><rect x="3" y="3" width="18" height="18" rx="5" /><path d="M14 21v-5a2 2 0 0 1 2-2h5M8 10h.01M12 10h.01" /></>,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8 14s1.3 2 4 2 4-2 4-2M9 9h.01M15 9h.01" /></>,
  send: <><path d="m21 3-7.2 18-3.8-7-7-3.8L21 3Z" /><path d="M10 14 21 3" /></>,
  download: <><path d="M12 3v12m0 0 4-4m-4 4-4-4" /><path d="M5 17v3h14v-3" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  pin: <><path d="m16 3 5 5-4 1-4 4-1 5-2-2-5 5-1-1 5-5-2-2 5-1 4-4 1-4Z" /></>,
  forward: <><path d="M14 5 21 12l-7 7v-4c-6 0-9 2-11 5 1-7 4-11 11-11V5Z" /></>,
  reply: <><path d="m10 17-5-5 5-5" /><path d="M5 12h8a6 6 0 0 1 6 6v1" /></>,
  check: <><path d="m5 12 4 4L19 6" /></>,
  back: <><path d="m15 18-6-6 6-6" /><path d="M9 12h11" /></>,
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
  down: <><path d="M12 4v15" /><path d="m6 13 6 6 6-6" /></>,
  account: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
  "switch-account": <><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M17 8h4m-2-2v4" /></>,
  settings: <><path d="M12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2Z" /><path d="m19.4 13.5 2-1.5-2-3.5-2.4.8a7.7 7.7 0 0 0-2.6-1.5L14 5h-4l-.4 2.8A7.7 7.7 0 0 0 7 9.3l-2.4-.8-2 3.5 2 1.5a7.7 7.7 0 0 0 0 3l-2 1.5 2 3.5 2.4-.8a7.7 7.7 0 0 0 2.6 1.5L10 25h4l.4-2.8a7.7 7.7 0 0 0 2.6-1.5l2.4.8 2-3.5-2-1.5a7.7 7.7 0 0 0 0-3Z" transform="translate(0 -3)" /></>,
  lock: <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3" /></>,
  sync: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.5 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.5-3" /></>,
  database: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  appearance: <><path d="M12 3a9 9 0 1 0 0 18h1.2a2 2 0 0 0 1.4-3.4 1.8 1.8 0 0 1 1.3-3.1H18a3 3 0 0 0 3-3c0-4.7-4-8.5-9-8.5Z" /><path d="M7.5 10h.01M11 7h.01M15.5 8.5h.01" /></>,
  bell: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" /></>,
  phone: <><path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 3a14 14 0 0 1-7-7l3-2-2-5Z" /></>,
  sliders: <><path d="M4 7h9m4 0h3M4 17h3m4 0h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  shield: <><path d="M12 3 20 6v5c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V6l8-3Z" /><path d="m9 12 2 2 4-4" /></>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
  camera: <><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></>,
  logout: <><path d="M10 4H5v16h5M14 8l4 4-4 4M8 12h10" /></>,
};

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
    >
      {icons[name]}
    </svg>
  );
}
