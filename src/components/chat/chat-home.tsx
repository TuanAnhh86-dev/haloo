"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { BrandMark } from "@/components/brand/brand-mark";

type IconName =
  | "chat"
  | "people"
  | "store"
  | "archive"
  | "search"
  | "compose"
  | "phone"
  | "video"
  | "info"
  | "pin"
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
};

const conversations: Conversation[] = [
  { id: "chat-1", title: "Đoạn chat 1", initial: "1", color: "from-[#3c7791] to-[#66519a]" },
  { id: "chat-2", title: "Đoạn chat 2", initial: "2", color: "from-[#8d557c] to-[#594b81]" },
  { id: "chat-3", title: "Đoạn chat 3", initial: "3", color: "from-[#47877a] to-[#405e87]" },
  { id: "chat-4", title: "Đoạn chat 4", initial: "4", color: "from-[#a46e50] to-[#6d527c]" },
  { id: "chat-5", title: "Đoạn chat 5", initial: "5", color: "from-[#5b65a5] to-[#874d7d]" },
  { id: "chat-6", title: "Đoạn chat 6", initial: "6", color: "from-[#397b91] to-[#4d6896]" },
  { id: "chat-7", title: "Đoạn chat 7", initial: "7", color: "from-[#985e68] to-[#62558c]" },
];

const icons: Record<IconName, ReactNode> = {
  chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" /></>,
  people: <><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.8M17 14a4.5 4.5 0 0 1 3.5 4.4" /></>,
  store: <><path d="M4 10v10h16V10M3 10l2-6h14l2 6" /><path d="M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M9 20v-5h6v5" /></>,
  archive: <><path d="M4 5h16v4H4zM6 9v11h12V9M10 13h4" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
  compose: <><path d="M13 5H5v14h14v-8" /><path d="m11 13 8.5-8.5a2.1 2.1 0 0 1 3 3L14 16l-4 1 1-4Z" /></>,
  phone: <path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 2a14 14 0 0 1-8-8l2-2-2-5Z" />,
  video: <><rect x="3" y="6" width="13" height="12" rx="3" /><path d="m16 10 5-3v10l-5-3" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  pin: <><path d="m16 3 5 5-4 1-4 5-2-2-5 5-2-2 5-5-2-2 5-4 1-4Z" /><path d="m8 16-4 5" /></>,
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
      className="grid size-10 place-items-center rounded-full text-[#aaa9ba] transition hover:bg-white/[0.07] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9a83ed] focus-visible:ring-offset-2 focus-visible:ring-offset-[#11141f]"
      type="button"
    >
      <Icon className="size-[19px]" name={name} />
    </button>
  );
}

export function ChatHome() {
  const [activeId, setActiveId] = useState(conversations[0].id);
  const [search, setSearch] = useState("");
  const [isThreadOpen, setIsThreadOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [temporaryMessages, setTemporaryMessages] = useState<string[]>([]);

  const filteredConversations = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("vi");
    if (!query) return conversations;
    return conversations.filter((conversation) =>
      conversation.title.toLocaleLowerCase("vi").includes(query),
    );
  }, [search]);

  const activeConversation = conversations.find((item) => item.id === activeId);
  function openConversation(id: string) {
    setActiveId(id);
    setIsThreadOpen(true);
    setTemporaryMessages([]);
  }

  function startNewConversation() {
    setActiveId("new");
    setIsThreadOpen(true);
    setTemporaryMessages([]);
  }

  function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if (!message) return;
    setTemporaryMessages((current) => [...current, message]);
    setDraft("");
  }

  return (
    <main className="relative isolate h-dvh overflow-hidden bg-[#08090d] p-0 text-[#f4f2f8] md:p-3 lg:p-4">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_12%_8%,rgba(94,72,170,0.12),transparent_30%),radial-gradient(ellipse_at_86%_92%,rgba(36,107,133,0.09),transparent_28%)]"
      />

      <div className="relative mx-auto flex h-full max-w-[1920px] gap-0 md:gap-3">
        <aside className="hidden w-[68px] shrink-0 flex-col items-center justify-between rounded-[24px] border border-white/[0.06] bg-[#101115]/95 py-4 shadow-[0_20px_70px_rgba(0,0,0,0.25)] md:flex">
          <div className="flex flex-col items-center gap-4">
            <Link aria-label="Haloo trang chủ" className="mb-1 block rounded-2xl p-1" href="/">
              <BrandMark className="size-10 object-contain" />
            </Link>
            <button
              aria-label="Đoạn chat"
              className="relative grid size-11 place-items-center rounded-[17px] bg-gradient-to-br from-[#323042] to-[#24232d] text-[#e6dcff] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_6px_18px_rgba(0,0,0,0.24)]"
              type="button"
            >
              <Icon className="size-[21px]" name="chat" />
              <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-[#59b8ff] ring-2 ring-[#292735]" />
            </button>
            <button aria-label="Danh bạ" className="grid size-11 place-items-center rounded-[17px] text-[#888996] transition hover:bg-white/[0.06] hover:text-[#e8e4f0]" type="button">
              <Icon className="size-[21px]" name="people" />
            </button>
            <button aria-label="Marketplace" className="grid size-11 place-items-center rounded-[17px] text-[#888996] transition hover:bg-white/[0.06] hover:text-[#e8e4f0]" type="button">
              <Icon className="size-[21px]" name="store" />
            </button>
            <button aria-label="Đã lưu" className="grid size-11 place-items-center rounded-[17px] text-[#888996] transition hover:bg-white/[0.06] hover:text-[#e8e4f0]" type="button">
              <Icon className="size-[21px]" name="archive" />
            </button>
          </div>

          <Link
            aria-label="Tài khoản"
            className="grid size-10 place-items-center rounded-full border border-white/10 bg-gradient-to-br from-[#504775] to-[#304158] text-xs font-semibold text-white shadow-lg"
            href="/account"
          >
            H
          </Link>
        </aside>

        <section
          className={`${isThreadOpen ? "hidden" : "flex"} w-full shrink-0 flex-col border-white/[0.06] bg-[#121318]/95 md:flex md:w-[320px] md:rounded-[24px] md:border lg:w-[350px]`}
        >
          <header className="flex h-[84px] shrink-0 items-center justify-between px-5 sm:px-6">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#888496]">
                HALOO MESSENGER
              </p>
              <h1 className="mt-1 text-[26px] font-bold tracking-[-0.045em] text-[#f3f1f8]">
                Đoạn chat
              </h1>
            </div>
            <button
              aria-label="Tạo đoạn chat mới"
              className="grid size-10 place-items-center rounded-full border border-white/[0.07] bg-white/[0.04] text-[#d9d5e5] transition hover:border-[#6b5aa1]/60 hover:bg-[#2b2638] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9a83ed]"
              onClick={startNewConversation}
              type="button"
            >
              <Icon className="size-[18px]" name="compose" />
            </button>
          </header>

          <div className="px-4 pb-4 sm:px-5">
            <label className="flex h-11 items-center gap-3 rounded-[15px] border border-white/[0.055] bg-[#1b1c23] px-3.5 text-[#9695a1] transition focus-within:border-[#7160aa]/70 focus-within:bg-[#20212a] focus-within:ring-4 focus-within:ring-[#7561b0]/10">
              <Icon className="size-[18px] shrink-0" name="search" />
              <input
                aria-label="Tìm đoạn chat"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-[#777783]"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Tìm kiếm cuộc trò chuyện"
                value={search}
              />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 sm:px-2.5">
            <div className="mb-2 flex items-center justify-between px-3 pt-1">
              <span className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[#777784]">
                Gần đây
              </span>
              <span className="rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-[#82818f]">
                {filteredConversations.length}
              </span>
            </div>
            <div className="space-y-1">
              {filteredConversations.map((conversation) => {
                const selected = activeId === conversation.id;
                return (
                  <button
                    aria-pressed={selected}
                    className={`group relative flex min-h-[76px] w-full items-center gap-3 rounded-[17px] px-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#9a83ed] ${
                      selected
                        ? "bg-gradient-to-r from-[#282b38] to-[#20232d] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.055)]"
                        : "hover:bg-white/[0.035]"
                    }`}
                    key={conversation.id}
                    onClick={() => openConversation(conversation.id)}
                    type="button"
                  >
                    {selected ? (
                      <span className="absolute bottom-4 left-0 top-4 w-[3px] rounded-full bg-gradient-to-b from-[#9a7bff] to-[#52b9ff]" />
                    ) : null}
                    <span className={`relative grid size-[48px] shrink-0 place-items-center rounded-full bg-gradient-to-br ${conversation.color} text-[14px] font-semibold text-white shadow-[0_5px_16px_rgba(0,0,0,0.18)]`}>
                      {conversation.initial}
                      <span className="absolute bottom-0 right-0 size-3 rounded-full border-[2.5px] border-[#202126] bg-[#6f7180]" />
                    </span>
                    <span className="min-w-0 flex-1 py-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-semibold text-[#e8e6ed]">
                          {conversation.title}
                        </span>
                        <span className="shrink-0 text-[10px] text-[#777783]">--</span>
                      </span>
                      <span className="mt-1 block truncate text-[11px] text-[#92919e]">
                        Nội dung tin nhắn sẽ hiển thị ở đây
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            {filteredConversations.length === 0 ? (
              <p className="px-4 py-6 text-[12px] text-[#92919e]">
                Không tìm thấy đoạn chat phù hợp.
              </p>
            ) : null}
          </div>

          <footer className="flex items-center gap-2.5 border-t border-white/[0.06] px-5 py-3.5">
            <span className="size-1.5 rounded-full bg-[#8e7bd5] shadow-[0_0_10px_rgba(142,123,213,0.6)]" />
            <p className="text-[10px] text-[#898895]">Cuộc trò chuyện đang để tạm thời</p>
          </footer>
        </section>

        <section
          className={`${isThreadOpen ? "flex" : "hidden"} min-w-0 flex-1 flex-col overflow-hidden border-white/[0.07] bg-[#0e111c] shadow-[0_24px_80px_rgba(0,0,0,0.28)] md:flex md:rounded-[24px] md:border`}
        >
          <header className="flex h-[76px] shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#11141f]/95 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                aria-label="Quay lại danh sách"
                className="grid size-9 shrink-0 place-items-center rounded-full text-[#aaa8b7] transition hover:bg-white/[0.07] hover:text-white md:hidden"
                onClick={() => setIsThreadOpen(false)}
                type="button"
              >
                <Icon className="size-5" name="back" />
              </button>
              <span className={`relative grid size-11 shrink-0 place-items-center rounded-full bg-gradient-to-br ${activeConversation?.color ?? "from-[#61749a] to-[#71558e]"} text-[13px] font-semibold text-white ring-2 ring-white/[0.08]`}>
                {activeConversation?.initial ?? "+"}
                <span className="absolute bottom-0 right-0 size-3 rounded-full border-[2.5px] border-[#171a25] bg-[#71727e]" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold text-[#f0eef6] sm:text-[15px]">
                  {activeConversation?.title ?? "Đoạn chat mới"}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#9695a2]">
                  <span className="size-1.5 rounded-full bg-[#8d7ae0]" />
                  Bản xem trước
                </span>
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
              <RoundAction label="Gọi thoại" name="phone" />
              <RoundAction label="Gọi video" name="video" />
              <RoundAction label="Thông tin đoạn chat" name="info" />
            </div>
          </header>

          <div className="shrink-0 border-b border-white/[0.045] bg-[#101421] px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3 rounded-[15px] border border-white/[0.045] bg-white/[0.025] px-3.5 py-2.5 sm:px-4">
              <span className="grid size-8 shrink-0 place-items-center rounded-[11px] bg-[#25293a] text-[#aaa6ba]">
                <Icon className="size-[17px]" name="pin" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[9px] font-semibold uppercase tracking-[0.16em] text-[#858391]">
                  Tin nhắn đã ghim
                </span>
                <span className="mt-0.5 block truncate text-[11px] font-medium text-[#cfccd8]">
                  Nội dung tạm thời sẽ hiển thị tại đây
                </span>
              </span>
              <span aria-hidden="true" className="text-sm text-[#858391]">⌄</span>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 flex-col justify-end overflow-y-auto bg-[radial-gradient(ellipse_at_18%_12%,rgba(87,74,145,0.17),transparent_34%),radial-gradient(ellipse_at_88%_82%,rgba(38,91,120,0.13),transparent_35%),linear-gradient(145deg,#0d1120,#12172a)] px-4 py-5 sm:px-8 sm:py-7">
            {temporaryMessages.length === 0 ? (
              <div className="absolute inset-0 grid place-items-center px-6 text-center">
                <div className="max-w-sm">
                  <div className="relative mx-auto grid size-[76px] place-items-center rounded-[25px] border border-white/[0.1] bg-gradient-to-br from-[#292943] to-[#171d2c] shadow-[0_18px_50px_rgba(0,0,0,0.2)]">
                    <span className="absolute -right-2 -top-2 size-4 rounded-full bg-[#8c75df] shadow-[0_0_22px_rgba(140,117,223,0.65)]" />
                    <Icon className="size-8 text-[#d2c8f2]" name="chat" />
                  </div>
                  <p className="mt-5 text-[15px] font-semibold tracking-[-0.02em] text-[#e9e6f1]">
                    Chưa có tin nhắn
                  </p>
                  <p className="mt-2 text-[11px] leading-5 text-[#9293a2]">
                    Nội dung hội thoại sẽ xuất hiện ở đây khi được kết nối.
                  </p>
                  <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.025] px-3 py-1.5 text-[9px] font-medium uppercase tracking-[0.12em] text-[#9a97a9]">
                    <span className="size-1 rounded-full bg-[#8b78dc]" />
                    Đang dùng dữ liệu tạm
                  </span>
                </div>
              </div>
            ) : (
              <div className="relative z-10 ml-auto flex max-w-[85%] flex-col items-end gap-2 sm:max-w-[70%]">
                {temporaryMessages.map((message, index) => (
                  <p
                    className="rounded-[19px] rounded-br-md border border-[#8f81dc]/20 bg-gradient-to-br from-[#d9cce9] to-[#c9c7ee] px-4 py-3 text-[13px] leading-6 text-[#262432] shadow-[0_8px_24px_rgba(0,0,0,0.15)]"
                    key={`${index}-${message.slice(0, 12)}`}
                  >
                    {message}
                  </p>
                ))}
                <span className="text-[9px] text-[#aaa7b5]">Bản xem trước · Chưa lưu</span>
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-white/[0.055] bg-[#111522] px-3 pb-3 pt-3 sm:px-5 sm:pb-4">
            <form
              className="flex min-h-[56px] items-center gap-1.5 rounded-[19px] border border-white/[0.065] bg-[#181d30] p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.18)] transition focus-within:border-[#8170c9]/50 focus-within:shadow-[0_10px_30px_rgba(87,69,151,0.12)] sm:gap-2 sm:rounded-full sm:px-2"
              onSubmit={handleSend}
            >
              <button aria-label="Ghi âm" className="hidden size-9 shrink-0 place-items-center rounded-full text-[#aaa7bb] transition hover:bg-white/[0.07] hover:text-[#eee9ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9a83ed] sm:grid" type="button">
                <Icon className="size-[18px]" name="mic" />
              </button>
              <button aria-label="Thêm ảnh" className="hidden size-9 shrink-0 place-items-center rounded-full text-[#aaa7bb] transition hover:bg-white/[0.07] hover:text-[#eee9ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9a83ed] sm:grid" type="button">
                <Icon className="size-[18px]" name="image" />
              </button>
              <button aria-label="Thêm nhãn dán" className="hidden size-9 shrink-0 place-items-center rounded-full text-[#aaa7bb] transition hover:bg-white/[0.07] hover:text-[#eee9ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9a83ed] sm:grid" type="button">
                <Icon className="size-[18px]" name="sticker" />
              </button>
              <input
                aria-label="Soạn tin nhắn"
                className="min-w-0 flex-1 bg-transparent px-2 text-[13px] text-white outline-none placeholder:text-[#858697]"
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Viết tin nhắn..."
                value={draft}
              />
              <button aria-label="Biểu tượng cảm xúc" className="grid size-9 shrink-0 place-items-center rounded-full text-[#b9a7d4] transition hover:bg-white/[0.07] hover:text-white" type="button">
                <Icon className="size-[18px]" name="smile" />
              </button>
              <button
                aria-label="Gửi tin nhắn"
                className="grid size-9 shrink-0 place-items-center rounded-[14px] bg-gradient-to-br from-[#8a72e6] to-[#5d75cf] text-white shadow-[0_5px_16px_rgba(99,94,205,0.25)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35 sm:rounded-full"
                disabled={!draft.trim()}
                type="submit"
              >
                <Icon className="size-[17px]" name="send" />
              </button>
            </form>
            <p className="mt-2 text-center text-[9px] text-[#767888]">
              Tin nhắn mới chỉ hiển thị tạm trong phiên này
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
