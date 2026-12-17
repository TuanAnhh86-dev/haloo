export type AuthUiLanguage = "vi" | "en";

function extractAuthErrorDetails(error: unknown) {
  const details =
    typeof error === "object" && error !== null
      ? (error as { code?: unknown; message?: unknown })
      : {};
  return {
    code: typeof details.code === "string" ? details.code.toLowerCase() : "",
    message: typeof details.message === "string" ? details.message.toLowerCase() : "",
  };
}

export function getPasswordUpdateErrorMessage(
  error: unknown,
  language: AuthUiLanguage = "vi",
): string {
  const { code, message } = extractAuthErrorDetails(error);
  const en = language === "en";

  if (code === "same_password" || message.includes("different from the old password")) {
    return en
      ? "Your new password must be different from your current password."
      : "Mật khẩu mới phải khác mật khẩu hiện tại.";
  }

  if (code === "weak_password" || message.includes("password should be at least")) {
    return en
      ? "Password is too weak. Please choose at least 6 characters that are harder to guess."
      : "Mật khẩu chưa đủ mạnh. Hãy chọn mật khẩu tối thiểu 6 ký tự và khó đoán hơn.";
  }

  if (code === "reauthentication_needed" || message.includes("reauthentication")) {
    return en
      ? "Your session needs to be refreshed before changing your password. Sign out and sign in again."
      : "Phiên đăng nhập cần xác thực lại trước khi đổi mật khẩu. Hãy đăng xuất rồi đăng nhập lại.";
  }

  if (
    code === "session_not_found" ||
    message.includes("auth session missing") ||
    message.includes("session missing")
  ) {
    return en
      ? "Your sign-in session has expired. Please sign in again."
      : "Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.";
  }

  if (
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    message.includes("rate limit") ||
    message.includes("for security purposes")
  ) {
    return en
      ? "You are doing that too quickly. Please wait a moment and try again."
      : "Bạn thao tác quá nhanh. Vui lòng đợi một lát rồi thử lại.";
  }

  return en
    ? "Could not update your password. Please try again."
    : "Không thể cập nhật mật khẩu. Vui lòng thử lại.";
}

export function getPasswordResetRequestErrorMessage(
  error: unknown,
  language: AuthUiLanguage = "vi",
): string {
  const { code, message } = extractAuthErrorDetails(error);
  const en = language === "en";

  if (code === "validation_failed" || message.includes("unable to validate email") || message.includes("invalid format")) {
    return en
      ? "Please enter a valid email address."
      : "Email không đúng định dạng. Vui lòng kiểm tra lại.";
  }

  if (
    code === "over_email_send_rate_limit" ||
    message.includes("email rate limit") ||
    message.includes("rate limit") ||
    message.includes("for security purposes")
  ) {
    return en
      ? "Too many reset emails requested. Please wait a moment before trying again."
      : "Bạn vừa yêu cầu gửi email đặt lại mật khẩu quá nhanh. Hãy chờ một lát rồi thử lại.";
  }

  if (message.includes("error sending recovery email") || message.includes("smtp")) {
    return en
      ? "Could not send the reset email right now. Check SMTP configuration in Supabase Auth."
      : "Chưa gửi được email đặt lại mật khẩu. Vui lòng thử lại sau ít phút.";
  }

  return en
    ? "Could not send the reset link. Please try again."
    : "Không thể gửi yêu cầu đặt lại mật khẩu. Vui lòng thử lại.";
}
