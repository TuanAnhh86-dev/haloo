"use client";

import { useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

type PasswordInputProps = {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  placeholder?: string;
  minLength?: number;
  required?: boolean;
  disabled?: boolean;
  inputClassName?: string;
};

export function PasswordInput({
  id,
  label,
  value,
  onChange,
  autoComplete = "new-password",
  placeholder,
  minLength,
  required = false,
  disabled = false,
  inputClassName = "min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3.5 pr-11 text-sm font-normal text-[var(--foreground)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:ring-2 focus:ring-[var(--focus-ring)]/20 disabled:cursor-not-allowed disabled:opacity-60",
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <label className="block space-y-1.5 text-sm font-medium text-[var(--foreground)]" htmlFor={id}>
      <span>{label}</span>
      <div className="relative">
        <input
          autoComplete={autoComplete}
          className={inputClassName}
          disabled={disabled}
          id={id}
          minLength={minLength}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          required={required}
          type={visible ? "text" : "password"}
          value={value}
        />
        <button
          aria-label={visible ? translateCurrentUiText("Ẩn mật khẩu") : translateCurrentUiText("Hiện mật khẩu")}
          aria-pressed={visible}
          className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:pointer-events-none disabled:opacity-50"
          disabled={disabled}
          onClick={() => setVisible((current) => !current)}
          type="button"
        >
          <Icon className="size-4" name={visible ? "eye-off" : "eye"} />
        </button>
      </div>
    </label>
  );
}
