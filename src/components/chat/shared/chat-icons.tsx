import type { ReactNode } from "react";

export type IconName =
  | "chat"
  | "search"
  | "compose"
  | "plus"
  | "list"
  | "mic"
  | "composer-mic"
  | "image"
  | "image-stack"
  | "folder"
  | "file"
  | "paperclip"
  | "paperclip-bold"
  | "smile"
  | "play"
  | "pause"
  | "replay"
  | "send"
  | "download"
  | "copy"
  | "trash"
  | "undo"
  | "redo"
  | "draw"
  | "eraser"
  | "move"
  | "rotate-left"
  | "rotate-right"
  | "zoom-in"
  | "zoom-out"
  | "rect"
  | "text"
  | "flip-h"
  | "eye"
  | "eye-off"
  | "more"
  | "pin"
  | "forward"
  | "check"
  | "back"
  | "close"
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
  | "bell-off"
  | "ban"
  | "phone"
  | "phone-missed"
  | "video"
  | "video-missed"
  | "info"
  | "alert"
  | "edit"
  | "chevron"
  | "link"
  | "volume"
  | "volume-off"
  | "shield"
  | "users"
  | "camera"
  | "camera-switch"
  | "screen-share"
  | "user-plus"
  | "video-off"
  | "mic-off"
  | "headphones"
  | "maximize"
  | "minimize"
  | "fit-contain"
  | "fit-cover"
  | "archive"
  | "inbox"
  | "user-check"
  | "user-x"
  | "grip"
  | "popout"
  | "columns-2"
  | "columns-3"
  | "minus"
  | "clock"
  | "calendar"
  | "sparkles"
  | "view-once"
  | "picture-in-picture"
  | "bookmark"
  | "bookmark-filled"
  | "timer"
  | "poll"
  | "blur"
  | "transcript"
  | "logout";

const icons: Record<IconName, ReactNode> = {
  chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
  compose: <><path d="M13 5H5v14h14v-8" /><path d="m11 13 8.5-8.5a2.1 2.1 0 0 1 3 3L14 16l-4 1 1-4Z" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  list: <><rect x="3.5" y="3.5" width="17" height="17" rx="4.3" strokeWidth="2.8" /><path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h7" strokeWidth="2.8" /></>,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></>,
  "composer-mic": <><rect x="8" y="2.5" width="8" height="13" rx="4" fill="currentColor" stroke="none" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" strokeWidth="2.8" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9" r="1.5" /><path d="m21 15-5-5L5 20" /></>,
  "image-stack": <>
    <path
      d="m4.2 8.5-2.5 7.8a3 3 0 0 0 2.1 3.8l11.1 3a2.8 2.8 0 0 0 3.5-2l.7-2.2H7.7a3.5 3.5 0 0 1-3.5-3.5V8.5Z"
      fill="currentColor"
      stroke="none"
    />
    <rect x="4.7" y="2.5" width="17.4" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="2.7" />
    <circle cx="9" cy="7" r="1.7" fill="currentColor" stroke="none" />
    <path
      d="m6.7 15.9 4.1-4.7a1.6 1.6 0 0 1 2.5-.1l1.7 1.8 2.2-2.6a1.6 1.6 0 0 1 2.5.1l2.4 3v2.5H6.7Z"
      fill="currentColor"
      stroke="none"
    />
  </>,
  folder: <><path d="M3 7.5a2.5 2.5 0 0 1 2.5-2.5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-10Z" /><path d="M3 10h18" /></>,
  file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></>,
  paperclip: <><path d="m8 12.5 7.1-7.1a3.1 3.1 0 0 1 4.4 4.4l-9.2 9.1a5 5 0 0 1-7.1-7.1l9.2-9.2" /></>,
  "paperclip-bold": <><path d="m8.6 12.7 7.2-7.2a3.2 3.2 0 0 1 4.5 4.5l-9.2 9.2a5.1 5.1 0 0 1-7.2-7.2l9.2-9.2" strokeWidth="2.8" /></>,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8 14s1.3 2 4 2 4-2 4-2M9 9h.01M15 9h.01" /></>,
  play: <><path d="M7.5 6Q7.5 4.2 9.01 5.18L17.99 11.02Q19.5 12 17.99 12.98L9.01 18.82Q7.5 19.8 7.5 18Z" fill="currentColor" stroke="none" /></>,
  pause: <><rect x="6.5" y="4.5" width="4" height="15" rx="1.6" fill="currentColor" stroke="none" /><rect x="13.5" y="4.5" width="4" height="15" rx="1.6" fill="currentColor" stroke="none" /></>,
  replay: <><path d="M4.5 10A8 8 0 1 1 4 13" /><path d="M4 5v5h5" /></>,
  send: <><path d="m21 3-7.2 18-3.8-7-7-3.8L21 3Z" /><path d="M10 14 21 3" /></>,
  download: <><path d="M12 3v12m0 0 4-4m-4 4-4-4" /><path d="M5 17v3h14v-3" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
  trash: <><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6" /><path d="M10 11v5m4-5v5" /></>,
  undo: <><path d="m9 14-5-5 5-5" /><path d="M4 9h9a7 7 0 0 1 7 7v2" /></>,
  redo: <><path d="m15 14 5-5-5-5" /><path d="M20 9h-9a7 7 0 0 0-7 7v2" /></>,
  draw: <><path d="m4 20 4.5-1 10.8-10.8a2.1 2.1 0 0 0-3-3L5.5 16 4 20Z" /><path d="m14.8 7.2 3 3" /></>,
  eraser: <><path d="m7 16 8.8-8.8a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L12 21H8l-5-5a2 2 0 0 1 0-2.8l4-4" /><path d="m7 16 5 5" /></>,
  move: <><path d="M12 2v20M2 12h20" /><path d="m8 6 4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4m12-8 4 4-4 4" /></>,
  "rotate-left": <><path d="M3 10V4m0 0h6M3 4l4 4a9 9 0 1 1-2 8" /></>,
  "rotate-right": <><path d="M21 10V4m0 0h-6m6 0-4 4a9 9 0 1 0 2 8" /></>,
  "zoom-in": <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5M10.8 8v5.6m-2.8-2.8h5.6" /></>,
  "zoom-out": <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5M8 10.8h5.6" /></>,
  rect: <rect x="4" y="5" width="16" height="14" rx="2.5" />,
  text: <><path d="M5 7V5h14v2" /><path d="M12 5v14" /><path d="M9 19h6" /></>,
  "flip-h": <><path d="M12 3v18" /><path d="m8 7-5 5 5 5V7Z" /><path d="m16 7 5 5-5 5V7Z" /></>,
  eye: <><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></>,
  "eye-off": <><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" /><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6 0 9.5 7 9.5 7a13.16 13.16 0 0 1-1.67 2.68" /><path d="M6.61 6.61A13.53 13.53 0 0 0 2.5 12s3.5 7 9.5 7a9.74 9.74 0 0 0 5.39-1.61" /><line x1="2" x2="22" y1="2" y2="22" /></>,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  pin: <><path d="m16 3 5 5-4 1-4 4-1 5-2-2-5 5-1-1 5-5-2-2 5-1 4-4 1-4Z" /></>,
  forward: <><path d="M14 5 21 12l-7 7v-4c-6 0-9 2-11 5 1-7 4-11 11-11V5Z" /></>,
  check: <><path d="m5 12 4 4L19 6" /></>,
  back: <><path d="m15 18-6-6 6-6" /><path d="M9 12h11" /></>,
  close: <><path d="M6 6l12 12M18 6 6 18" /></>,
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
  "bell-off": <><path d="M10.3 4.2A6 6 0 0 1 18 9c0 2.6.6 4.4 1.3 5.7M6 9c0 4.5-1.5 6.4-2.5 8H17M10 21h4M3 3l18 18" /></>,
  ban: <><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></>,
  phone: <><path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 3a14 14 0 0 1-7-7l3-2-2-5Z" /></>,
  "phone-missed": <>
    <path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 3a14 14 0 0 1-7-7l3-2-2-5Z" fill="currentColor" stroke="none" />
    <path d="m14.5 5.5 5 5m0-5-5 5" strokeWidth="2.2" />
  </>,
  video: <><rect x="3" y="6" width="13" height="12" rx="3" /><path d="m16 10 5-3v10l-5-3" /></>,
  "video-missed": <>
    <rect x="2.5" y="6.5" width="13.5" height="11" rx="2.5" fill="currentColor" stroke="none" />
    <path d="M16.5 10.2 21.5 7.4v9.2l-5-2.8Z" fill="currentColor" stroke="none" />
    <path d="M7.3 10.1 11.1 13.9m0-3.8-3.8 3.8" stroke="var(--call-card-icon-bg)" strokeWidth="2.1" />
  </>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></>,
  alert: <>
    <circle cx="12" cy="12" r="10" fill="currentColor" stroke="none" />
    <path d="M12 6.5v8" stroke="#fff" strokeWidth="2.8" />
    <circle cx="12" cy="17.8" r="1.5" fill="#fff" stroke="none" />
  </>,
  edit: <><path d="m14 5 5 5M4 20l4.5-1 11-11a2.1 2.1 0 0 0-3-3L5.5 16 4 20Z" /></>,
  chevron: <><path d="m9 18 6-6-6-6" /></>,
  volume: <><path d="M4 10v4h4l5 4V6l-5 4H4Z" /><path d="M17 9a5 5 0 0 1 0 6m2-9a9 9 0 0 1 0 12" /></>,
  "volume-off": <><path d="M4 10v4h4l5 4V6l-5 4H4Z" /><path d="m17 9.5 4 5m0-5-4 5" /></>,
  shield: <><path d="M12 3 20 6v5c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V6l8-3Z" /><path d="m9 12 2 2 4-4" /></>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
  camera: <><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></>,
  "camera-switch": <><path d="M20 7h-3l-2-2H9L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2Z" /><path d="M9.5 11.5A3.2 3.2 0 0 1 14.8 11l1.2 1m-1.5 3.5a3.2 3.2 0 0 1-5.3.5L8 15" /><path d="M16 9.5V12h-2.5M8 17.5V15h2.5" /></>,
  "screen-share": <><path d="M13 3H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3" /><path d="M8 21h8" /><path d="M12 17v4" /><path d="m17 8 5-5" /><path d="M17 3h5v5" /></>,
  "user-plus": <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" x2="19" y1="8" y2="14" /><line x1="22" x2="16" y1="11" y2="11" /></>,
  "video-off": <><line x1="2" x2="22" y1="2" y2="22" /><path d="M10.66 6H14a2 2 0 0 1 2 2v2.5l5.25-3.15A1 1 0 0 1 23 8.2v7.6a1 1 0 0 1-1.75.85L16 13.5V16a2 2 0 0 1-.58 1.41" /><path d="M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2" /></>,
  "mic-off": <><line x1="2" x2="22" y1="2" y2="22" /><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" /><path d="M5 10v2a7 7 0 0 0 12 5" /><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" /><path d="M9 9v3a3 3 0 0 0 5.12 2.12" /><line x1="12" x2="12" y1="19" y2="22" /></>,
  headphones: <><path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" /></>,
  maximize: <><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" /></>,
  minimize: <><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" /></>,
  "fit-contain": <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M9 9H6v6h3M15 9h3v6h-3" /></>,
  "fit-cover": <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 10V8h2M17 10V8h-2M7 14v2h2M17 14v2h-2" /></>,
  archive: <><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4" /></>,
  inbox: <><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>,
  "user-check": <><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><path d="m17 11 2 2 4-4" /></>,
  "user-x": <><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><path d="m17 8 5 5M22 8l-5 5" /></>,
  grip: <><circle cx="9" cy="6" r="1.2" fill="currentColor" stroke="none" /><circle cx="15" cy="6" r="1.2" fill="currentColor" stroke="none" /><circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none" /><circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none" /><circle cx="9" cy="18" r="1.2" fill="currentColor" stroke="none" /><circle cx="15" cy="18" r="1.2" fill="currentColor" stroke="none" /></>,
  popout: <><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><path d="M15 3h6v6" /><path d="M10 14 21 3" /></>,
  "columns-2": <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></>,
  "columns-3": <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 4v16" /></>,
  minus: <><path d="M5 12h14" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.2 2" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" /></>,
  sparkles: <><path d="m12 3 1.7 4.6L18.3 9.3l-4.6 1.7L12 15.6l-1.7-4.6L5.7 9.3l4.6-1.7L12 3Z" /><path d="m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" /></>,
  "view-once": (
    <>
      <path d="M12 3a9 9 0 0 1 0 18" />
      <path d="M12 3a9 9 0 0 0 0 18" strokeDasharray="2.5 2.5" />
      <path d="M10.8 9.2 12.2 8v8" />
      <path d="M10.4 16h3.5" />
    </>
  ),
  "picture-in-picture": <><rect x="3" y="4" width="18" height="15" rx="2.5" /><rect x="12" y="11" width="7" height="5" rx="1" fill="currentColor" stroke="none" /></>,
  bookmark: <><path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4V4.5Z" /></>,
  "bookmark-filled": <><path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4V4.5Z" fill="currentColor" stroke="none" /></>,
  timer: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2.5" /><path d="M9.5 2h5M12 2v3" /></>,
  poll: <><rect x="4" y="4" width="16" height="16" rx="2.5" /><path d="M8 15v-3M12 15V8M16 15v-5" strokeWidth="2.2" /></>,
  blur: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.5" /><path d="M4.6 7.5h4.2M15.2 7.5h4.2M3.5 12h5M15.5 12h5M4.6 16.5h4.2M15.2 16.5h4.2" opacity="0.65" /></>,
  transcript: <><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M7 9h10M7 13h7M7 17h4" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.8 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.8-1.7" /></>,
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
