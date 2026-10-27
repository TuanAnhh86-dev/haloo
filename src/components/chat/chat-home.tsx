"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { BrandMark } from "@/components/brand/brand-mark";

type IconName =
  | "chat"
  | "people"
  | "archive"
  | "search"
  | "compose"
  | "phone"
  | "video"
  | "info"
  | "mic"
  | "image"
  | "sticker"
  | "smile"
  | "send"
  | "back";

type Conversation = {
  id: string;
  title: string;
  initial: string;
  color: string;
  messages: string[];
};

const initialConversations: Conversation[] = [
  { id: "chat-1", title: "Đoạn chat", initial: "H", color: "from-[#2bcde0] to-[#825cff]", messages: [] },
];

const icons: Record<IconName, ReactNode> = {
  chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" /></>,
  people: <><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.8M17 14a4.5 4.5 0 0 1 3.5 4.4" /></>,
  archive: <><path d="M4 5h16v4H4zM6 9v11h12V9M10 13h4" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
  compose: <><path d="M13 5H5v14h14v-8" /><path d="m11 13 8.5-8.5a2.1 2.1 0 0 1 3 3L14 16l-4 1 1-4Z" /></>,
  phone: <path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 2a14 14 0 0 1-8-8l2-2-2-5Z" />,
  video: <><rect x="3" y="6" width="13" height="12" rx="3" /><path d="m16 10 5-3v10l-5-3" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9" r="1.5" /><path d="m21 15-5-5L5 20" /></>,
  sticker: <><rect x="3" y="3" width="18" height="18" rx="5" /><path d="M14 21v-5a2 2 0 0 1 2-2h5M8 10h.01M12 10h.01" /></>,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8 14s1.3 2 4 2 4-2 4-2M9 9h.01M15 9h.01" /></>,
  send: <><path d="m21 3-7.2 18-3.8-7-7-3.8L21 3Z" /><path d="M10 14 21 3" /></>,
  back: <><path d="m15 18-6-6 6-6" /><path d="M9 12h11" /></>,
};

function Icon({ name, className = "" }: { name: IconName; className?: string }) {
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

function RoundAction({ name, label }: { name: IconName; label: string }) {
  return (
    <button
      aria-label={label}
      className="grid size-10 place-items-center rounded-full text-[#aaa9ba] transition hover:bg-[#30264b] hover:text-[#5ce0d3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#aa91ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#121729]"
      type="button"
    >
      <Icon className="size-[19px]" name={name} />
    </button>
  );
}

export function ChatHome() {
  const [conversations, setConversations] = useState(initialConversations);
  const [activeId, setActiveId] = useState(initialConversations[0].id);
  const [isThreadOpen, setIsThreadOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const activeConversation =
    conversations.find((conversation) => conversation.id === activeId) ?? conversations[0];
  const temporaryMessages = activeConversation.messages;
  const normalizedSearch = search.trim().toLocaleLowerCase("vi");
  const filteredConversations = conversations.filter((conversation) =>
    conversation.title.toLocaleLowerCase("vi").includes(normalizedSearch),
  );

  function openConversation(id: string) {
    setActiveId(id);
    setDraft("");
    setIsThreadOpen(true);
  }

  function startNewConversation() {
    const conversation: Conversation = {
      id: `chat-${crypto.randomUUID()}`,
      title: `Đoạn chat mới ${conversations.length + 1}`,
      initial: "+",
      color: "from-[#ff71bd] to-[#8562ff]",
      messages: [],
    };

    setConversations((current) => [conversation, ...current]);
    setActiveId(conversation.id);
    setDraft("");
    setSearch("");
    setIsThreadOpen(true);
  }

  function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if (!message) return;
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === activeId
          ? { ...conversation, messages: [...conversation.messages, message] }
          : conversation,
      ),
    );
    setDraft("");
  }

  return (
    <main className="relative isolate h-dvh overflow-hidden bg-[#0b0e18] p-0 text-[#f4f2f8] md:p-3 lg:p-4">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_12%_8%,rgba(140,96,255,0.27),transparent_34%),radial-gradient(ellipse_at_86%_92%,rgba(36,213,226,0.18),transparent_32%)]"
      />

      <div className="relative mx-auto flex h-full max-w-[1920px] gap-0 md:gap-3">
        <aside className="hidden w-[68px] shrink-0 flex-col items-center justify-between rounded-[24px] border border-white/[0.08] bg-[#151927]/95 py-4 shadow-[0_20px_70px_rgba(0,0,0,0.25)] md:flex">
          <div className="flex flex-col items-center gap-4">
            <Link aria-label="Haloo trang chủ" className="mb-1 block rounded-2xl p-1" href="/">
              <BrandMark className="size-10 object-contain" />
            </Link>
            <button
              aria-label="Đoạn chat"
              className="relative grid size-11 place-items-center rounded-[17px] bg-[#29213f] text-[#e5d9ff] shadow-[inset_0_0_0_1px_rgba(171,137,255,0.2),0_6px_18px_rgba(0,0,0,0.24)]"
              type="button"
            >
              <Icon className="size-[21px]" name="chat" />
              <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-[#44dfd0] ring-2 ring-[#29213f]" />
            </button>
            <button aria-label="Danh bạ" className="grid size-11 place-items-center rounded-[17px] text-[#8e91a2] transition hover:bg-white/[0.06] hover:text-[#44dfd0]" type="button">
              <Icon className="size-[21px]" name="people" />
            </button>
            <button aria-label="Đã lưu" className="grid size-11 place-items-center rounded-[17px] text-[#8e91a2] transition hover:bg-white/[0.06] hover:text-[#44dfd0]" type="button">
              <Icon className="size-[21px]" name="archive" />
            </button>
          </div>

          <Link
            aria-label="Tài khoản"
            className="grid size-10 place-items-center rounded-full border border-[#8064d9]/50 bg-[#29213f] text-xs font-semibold text-[#e6dcff]"
            href="/account"
          >
            H
          </Link>
        </aside>

        <section
          className={`${isThreadOpen ? "hidden" : "flex"} w-full shrink-0 flex-col border-white/[0.08] bg-[#151927]/95 md:flex md:w-[320px] md:rounded-[24px] md:border lg:w-[350px]`}
        >
          <header className="flex h-[84px] shrink-0 items-center justify-between px-5 sm:px-6">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#57d8e7]">
                HALOO MESSENGER
              </p>
              <h1 className="mt-1 text-[26px] font-bold tracking-[-0.045em] text-[#f5f3ff]">
                Đoạn chat
              </h1>
            </div>
            <button
              aria-label="Tạo chat mới"
              className="grid size-10 place-items-center rounded-full bg-[#7959f5] text-white transition hover:bg-[#9278ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c6b8ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#151925]"
              onClick={startNewConversation}
              title="Tạo chat mới"
              type="button"
            >
              <Icon className="size-[18px]" name="compose" />
            </button>
          </header>

          <div className="px-4 pb-4 sm:px-5">
            <label className="flex h-11 items-center gap-3 rounded-[15px] border border-[#414a6b] bg-[#222a46] px-3.5 text-[#c3c6d8] transition focus-within:border-[#a48cff] focus-within:ring-4 focus-within:ring-[#8d70ff]/25">
              <Icon className="size-[18px] shrink-0 text-[#65e6e2]" name="search" />
              <input
                aria-label="Tìm đoạn chat"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-[#b9bdd2]"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Tìm đoạn chat"
                value={search}
              />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 sm:px-2.5">
            <div className="mb-2 flex items-center justify-between px-3 pt-1">
              <span className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[#9293a4]">
                Gần đây
              </span>
              <span className="rounded-md bg-[#29213f] px-1.5 py-0.5 text-[10px] text-[#d0bdff]">
                {filteredConversations.length}
              </span>
            </div>
            <div className="space-y-1">
              {filteredConversations.map((conversation) => (
                <button
                  aria-pressed={activeId === conversation.id}
                  className={`group relative flex min-h-[76px] w-full items-center gap-3 rounded-[17px] border px-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#b39aff] ${
                    activeId === conversation.id
                      ? "border-[#7561b4] bg-[#29213f]"
                      : "border-transparent hover:border-[#493b70] hover:bg-[#211d32]"
                  }`}
                  key={conversation.id}
                  onClick={() => openConversation(conversation.id)}
                  type="button"
                >
                  <span className={`relative grid size-[48px] shrink-0 place-items-center rounded-full bg-gradient-to-br ${conversation.color} text-[14px] font-semibold text-white shadow-[0_5px_16px_rgba(70,60,150,0.28)]`}>
                    {conversation.initial}
                    <span className="absolute bottom-0 right-0 size-3 rounded-full border-[2.5px] border-[#211d31] bg-[#55dfba]" />
                  </span>
                  <span className="min-w-0 flex-1 py-1">
                    <span className="truncate text-[13px] font-semibold text-[#f2efff]">
                      {conversation.title}
                    </span>
                    <span className="mt-1 block truncate text-[11px] text-[#b7b0c9]">
                      {conversation.messages[conversation.messages.length - 1] ?? "Chưa có tin nhắn"}
                    </span>
                  </span>
                </button>
              ))}
              {filteredConversations.length === 0 ? (
                <p className="px-3 py-5 text-sm text-[#a9a8b8]">
                  Không tìm thấy đoạn chat.
                </p>
              ) : null}
            </div>
          </div>

          <footer className="flex items-center gap-2.5 border-t border-white/[0.06] px-5 py-3.5">
            <span className="size-1.5 rounded-full bg-[#4dded0]" />
            <p className="text-[10px] text-[#9892a6]">
              {conversations.length} cuộc trò chuyện · Tạm thời trong phiên này
            </p>
          </footer>
        </section>

        <section
          className={`${isThreadOpen ? "flex" : "hidden"} min-w-0 flex-1 flex-col overflow-hidden border border-[#494263] bg-[#12182a] shadow-[0_24px_80px_rgba(0,0,0,0.3)] md:rounded-[24px]`}
        >
          <header className="flex h-[76px] shrink-0 items-center justify-between border-b border-[#363957] bg-[#19213a] px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                aria-label="Quay lại danh sách"
                className="grid size-9 shrink-0 place-items-center rounded-full text-[#aaa8ba] transition hover:bg-[#2b2943] hover:text-[#a6f5f0] md:hidden"
                onClick={() => setIsThreadOpen(false)}
                type="button"
              >
                <Icon className="size-5" name="back" />
              </button>
              <span className={`relative grid size-11 shrink-0 place-items-center rounded-full bg-gradient-to-br ${activeConversation.color} text-[13px] font-semibold text-white ring-2 ring-[#4bded1]/40`}>
                {activeConversation.initial}
                <span className="absolute bottom-0 right-0 size-3 rounded-full border-[2.5px] border-[#141829] bg-[#55dfba]" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold text-[#f3f0ff] sm:text-[15px]">
                  {activeConversation.title}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#aaa8ba]">
                  <span className="size-1.5 rounded-full bg-[#49dccc]" />
                  Đang dùng dữ liệu mẫu
                </span>
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
              <RoundAction label="Gọi thoại" name="phone" />
              <RoundAction label="Gọi video" name="video" />
              <RoundAction label="Thông tin đoạn chat" name="info" />
            </div>
          </header>

          <div className="relative flex min-h-0 flex-1 flex-col justify-end overflow-y-auto bg-[radial-gradient(ellipse_at_16%_8%,rgba(129,83,246,0.26),transparent_38%),radial-gradient(ellipse_at_90%_88%,rgba(36,198,218,0.2),transparent_40%),linear-gradient(145deg,#151b32,#1b2743)] px-4 py-5 sm:px-8 sm:py-7">
            {temporaryMessages.length === 0 ? (
              <div className="absolute inset-0 grid place-items-center px-6 text-center">
                <div className="max-w-sm">
                  <div className="relative mx-auto grid size-[76px] place-items-center rounded-[25px] border border-[#8d78d6]/70 bg-[#302851] shadow-[0_12px_38px_rgba(0,0,0,0.28)]">
                    <span className="absolute -right-2 -top-2 size-4 rounded-full bg-[#46dccc] ring-4 ring-[#46dccc]/10" />
                    <Icon className="size-8 text-[#d0c0ff]" name="chat" />
                  </div>
                  <p className="mt-5 text-[15px] font-semibold tracking-[-0.02em] text-[#f1efff]">
                    Chưa có tin nhắn
                  </p>
                  <p className="mt-2 text-[11px] leading-5 text-[#b1afc1]">
                    Gửi lời chào đầu tiên nhé.
                  </p>
                </div>
              </div>
            ) : (
              <div className="relative z-10 ml-auto flex max-w-[85%] flex-col items-end gap-2 sm:max-w-[70%]">
                {temporaryMessages.map((message, index) => (
                  <p
                    className="rounded-[19px] rounded-br-md border border-[#bba8ff]/30 bg-gradient-to-r from-[#b8f3ed] to-[#d3c4ff] px-4 py-3 text-[13px] leading-6 text-[#191729] shadow-[0_8px_24px_rgba(0,0,0,0.2)]"
                    key={`${index}-${message.slice(0, 12)}`}
                  >
                    {message}
                  </p>
                ))}
                <span className="text-[9px] text-[#aaa7b5]">Bản xem trước · Chưa lưu</span>
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-[#363957] bg-[#19213a] px-3 pb-3 pt-3 sm:px-5 sm:pb-4">
            <form
              className="flex min-h-[56px] items-center gap-1.5 rounded-[19px] border border-[#495376] bg-[#252d4b] p-1.5 transition focus-within:border-[#ad96ff] focus-within:ring-4 focus-within:ring-[#8d70ff]/20 sm:gap-2 sm:rounded-full sm:px-2"
              onSubmit={handleSend}
            >
              <button aria-label="Ghi âm" className="hidden size-9 shrink-0 place-items-center rounded-full text-[#a7a9be] transition hover:bg-white/[0.07] hover:text-[#54e0d2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#54e0d2] sm:grid" type="button">
                <Icon className="size-[18px]" name="mic" />
              </button>
              <button aria-label="Thêm ảnh" className="hidden size-9 shrink-0 place-items-center rounded-full text-[#a7a9be] transition hover:bg-white/[0.07] hover:text-[#54e0d2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#54e0d2] sm:grid" type="button">
                <Icon className="size-[18px]" name="image" />
              </button>
              <button aria-label="Thêm nhãn dán" className="hidden size-9 shrink-0 place-items-center rounded-full text-[#a7a9be] transition hover:bg-white/[0.07] hover:text-[#54e0d2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#54e0d2] sm:grid" type="button">
                <Icon className="size-[18px]" name="sticker" />
              </button>
              <input
                aria-label="Soạn tin nhắn"
                className="min-w-0 flex-1 bg-transparent px-2 text-[13px] text-white outline-none placeholder:text-[#a3a5ba]"
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Viết tin nhắn..."
                value={draft}
              />
              <button aria-label="Biểu tượng cảm xúc" className="grid size-9 shrink-0 place-items-center rounded-full text-[#c3b3ff] transition hover:bg-white/[0.07] hover:text-[#58e2d5]" type="button">
                <Icon className="size-[18px]" name="smile" />
              </button>
              <button
                aria-label="Gửi tin nhắn"
                className="grid size-9 shrink-0 place-items-center rounded-[14px] bg-[#875fff] text-white transition hover:bg-[#9a7aff] disabled:cursor-not-allowed disabled:opacity-35 sm:rounded-full"
                disabled={!draft.trim()}
                type="submit"
              >
                <Icon className="size-[17px]" name="send" />
              </button>
            </form>
            <p className="mt-2 text-center text-[9px] text-[#9696a7]">
              Tin nhắn mới chỉ hiển thị tạm trong phiên này
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
