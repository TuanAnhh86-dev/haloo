import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROVIDER_TIMEOUT_MS = 12_000;

async function fetchProvider(
  request: Request,
  url: string,
  init: RequestInit,
): Promise<Response | null> {
  try {
    return await fetch(url, {
      ...init,
      signal: AbortSignal.any([
        request.signal,
        AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      ]),
    });
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
  }

  const { data: userResult, error: authError } = await supabase.auth.getUser();
  if (authError || !userResult?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const groqKey = process.env.GROQ_API_KEY?.trim() ?? "";
  const geminiKey =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    process.env.GOOGLE_API_KEY?.trim() ||
    "";
  const openAiKey = process.env.OPENAI_API_KEY?.trim() ?? "";
  const deepgramKey = process.env.DEEPGRAM_API_KEY?.trim() ?? "";

  if (!groqKey && !geminiKey && !openAiKey && !deepgramKey) {
    return NextResponse.json(
      { supported: false, error: "STT provider key is not configured" },
      { status: 501, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid multipart form data" }, { status: 400 });
  }

  const file = formData.get("file");
  const attachmentId = formData.get("attachmentId");
  const languageRaw = formData.get("language");
  const language = typeof languageRaw === "string" && languageRaw === "en" ? "en" : "vi";

  if (typeof attachmentId !== "string" || !UUID_PATTERN.test(attachmentId)) {
    return NextResponse.json({ error: "Invalid audio attachment" }, { status: 400 });
  }

  const { data: attachment, error: attachmentError } = await supabase
    .from("message_attachments")
    .select("id, file_kind, mime_type, recalled_at")
    .eq("id", attachmentId)
    .maybeSingle();
  if (attachmentError) {
    return NextResponse.json({ error: "Could not verify audio attachment" }, { status: 500 });
  }
  if (!attachment || attachment.recalled_at !== null) {
    return NextResponse.json({ error: "Audio attachment not found" }, { status: 404 });
  }
  if (
    attachment.file_kind !== "audio" &&
    !attachment.mime_type.toLowerCase().startsWith("audio/")
  ) {
    return NextResponse.json({ error: "Transcription is only supported for audio" }, { status: 400 });
  }

  if (!(file instanceof File) || file.size < 1 || file.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: "Invalid audio file" }, { status: 400 });
  }

  if (groqKey) {
    const upstreamForm = new FormData();
    upstreamForm.append("file", file, file.name || "voice.webm");
    upstreamForm.append("model", "whisper-large-v3-turbo");
    upstreamForm.append("language", language);
    upstreamForm.append("temperature", "0");
    upstreamForm.append(
      "prompt",
      language === "en"
        ? "Transcribe the speech verbatim. Preserve names and short conversational phrases."
        : "Chép nguyên văn tiếng Việt, giữ dấu và cách xưng hô tự nhiên. Không tự thêm từ không nghe rõ.",
    );

    const groqRes = await fetchProvider(request, "https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${groqKey}`,
      },
      body: upstreamForm,
    });

    if (groqRes?.ok) {
      const json = (await groqRes.json()) as { text?: unknown };
      const transcript = typeof json.text === "string" ? json.text.trim() : "";
      return NextResponse.json(
        { transcript },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (!geminiKey && !openAiKey && !deepgramKey) {
      return NextResponse.json(
        { error: "Groq transcription request failed" },
        { status: 502, headers: { "Cache-Control": "private, no-store" } },
      );
    }
  }

  if (openAiKey) {
    const upstreamForm = new FormData();
    upstreamForm.append("file", file, file.name || "voice.webm");
    upstreamForm.append("model", "whisper-1");
    upstreamForm.append("language", language);

    const openAiRes = await fetchProvider(request, "https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openAiKey}`,
      },
      body: upstreamForm,
    });

    if (openAiRes?.ok) {
      const json = (await openAiRes.json()) as { text?: unknown };
      const transcript = typeof json.text === "string" ? json.text.trim() : "";
      return NextResponse.json(
        { transcript },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (!geminiKey && !deepgramKey) {
      return NextResponse.json(
        { error: "OpenAI transcription request failed" },
        { status: 502, headers: { "Cache-Control": "private, no-store" } },
      );
    }
  }

  if (geminiKey) {
    const arrayBuffer = await file.arrayBuffer();
    const base64Audio = Buffer.from(arrayBuffer).toString("base64");
    const mimeType = (file.type || "audio/webm").split(";")[0];

    const geminiRes = await fetchProvider(
      request,
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Transcribe this voice message accurately in ${language === "en" ? "English" : "Vietnamese"}. Return only the exact spoken words, or an empty string if there is no speech.`,
                },
                {
                  inlineData: {
                    mimeType,
                    data: base64Audio,
                  },
                },
              ],
            },
          ],
        }),
      },
    );

    if (geminiRes?.ok) {
      const geminiJson = (await geminiRes.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
      };
      const transcript =
        geminiJson.candidates?.[0]?.content?.parts
          ?.map((part) => (typeof part.text === "string" ? part.text : ""))
          .join(" ")
          .trim() ?? "";

      return NextResponse.json(
        { transcript },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (!deepgramKey) {
      return NextResponse.json(
        { error: "Gemini transcription request failed" },
        { status: 502, headers: { "Cache-Control": "private, no-store" } },
      );
    }
  }

  const audioBuffer = await file.arrayBuffer();
  const mimeType = (file.type || "audio/webm").split(";")[0];
  const deepgramRes = await fetchProvider(
    request,
    `https://api.deepgram.com/v1/listen?model=nova-2&language=${language}&smart_format=true`,
    {
      method: "POST",
      headers: {
        Authorization: `Token ${deepgramKey}`,
        "Content-Type": mimeType,
      },
      body: audioBuffer,
    },
  );

  if (!deepgramRes?.ok) {
    return NextResponse.json(
      { error: "Deepgram transcription request failed" },
      { status: 502, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const deepgramJson = (await deepgramRes.json()) as {
    results?: { channels?: Array<{ alternatives?: Array<{ transcript?: unknown }> }> };
  };
  const transcript =
    deepgramJson.results?.channels?.[0]?.alternatives?.[0]?.transcript;

  return NextResponse.json(
    { transcript: typeof transcript === "string" ? transcript.trim() : "" },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
