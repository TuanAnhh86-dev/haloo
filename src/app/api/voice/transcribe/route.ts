import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
  }

  const { data: userResult, error: authError } = await supabase.auth.getUser();
  if (authError || !userResult?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const openAiKey = process.env.OPENAI_API_KEY?.trim() ?? "";
  const geminiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
  if (!openAiKey && !geminiKey) {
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
  const languageRaw = formData.get("language");
  const language = typeof languageRaw === "string" && languageRaw === "en" ? "en" : "vi";

  if (!(file instanceof File) || file.size < 1 || file.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: "Invalid audio file" }, { status: 400 });
  }

  if (openAiKey) {
    const upstreamForm = new FormData();
    upstreamForm.append("file", file, file.name || "voice.webm");
    upstreamForm.append("model", "whisper-1");
    upstreamForm.append("language", language);

    const openAiRes = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openAiKey}`,
      },
      body: upstreamForm,
    });

    if (!openAiRes.ok) {
      return NextResponse.json(
        { error: "OpenAI transcription request failed" },
        { status: 502, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const json = (await openAiRes.json()) as { text?: unknown };
    const transcript = typeof json.text === "string" ? json.text.trim() : "";
    return NextResponse.json(
      { transcript },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const base64Audio = Buffer.from(arrayBuffer).toString("base64");
  const mimeType = (file.type || "audio/webm").split(";")[0];

  const geminiRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Transcribe this voice message accurately in ${language === "en" ? "English" : "Vietnamese"}. Return only the transcribed spoken text.`,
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

  if (!geminiRes.ok) {
    return NextResponse.json(
      { error: "Gemini transcription request failed" },
      { status: 502, headers: { "Cache-Control": "private, no-store" } },
    );
  }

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
