// Fonction Supabase « quran-audio » : donne les liens audio des versets
// (récitation de Mishari Rashid al-Afasy) depuis l'API de la Fondation Quran.
// Secrets à créer dans Supabase : QF_CLIENT_ID et QF_CLIENT_SECRET.

const TOKEN_URL = "https://oauth2.quran.foundation/oauth2/token";
const API = "https://apis.quran.foundation/content/api/v4";
const AUDIO_BASE = "https://verses.quran.foundation/";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

let tokenCache: { token: string; exp: number } | null = null;
let reciterCache: { id: number; name: string } | null = null;
const surahCache = new Map<number, { t: number; body: unknown }>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

async function getToken(): Promise<string> {
  const now = Date.now();
  if (tokenCache && tokenCache.exp - 60_000 > now) return tokenCache.token;
  const id = Deno.env.get("QF_CLIENT_ID") ?? "";
  const secret = Deno.env.get("QF_CLIENT_SECRET") ?? "";
  if (!id || !secret) throw new Error("secrets QF_CLIENT_ID / QF_CLIENT_SECRET manquants");
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Authorization": "Basic " + btoa(`${id}:${secret}`),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "content" }),
  });
  if (!r.ok) throw new Error("token " + r.status + " " + (await r.text()).slice(0, 200));
  const j = await r.json();
  tokenCache = { token: j.access_token, exp: now + (j.expires_in ?? 3600) * 1000 };
  return tokenCache.token;
}

async function qf(path: string): Promise<any> {
  const token = await getToken();
  const r = await fetch(API + path, {
    headers: {
      "x-auth-token": token,
      "x-client-id": Deno.env.get("QF_CLIENT_ID") ?? "",
    },
  });
  if (!r.ok) throw new Error("api " + r.status + " " + path);
  return r.json();
}

async function getReciter(): Promise<{ id: number; name: string }> {
  if (reciterCache) return reciterCache;
  const j = await qf("/resources/recitations");
  const list: any[] = j.recitations ?? [];
  const found = list.find((x) => /afasy/i.test(String(x.reciter_name ?? x.translated_name?.name ?? "")));
  if (!found) throw new Error("récitation d'Alafasy introuvable dans la liste");
  reciterCache = { id: found.id, name: String(found.reciter_name ?? "Mishari Rashid al-Afasy") };
  return reciterCache;
}

async function getSurahAudio(surah: number, recId: number): Promise<any> {
  // Chemin principal ; si l'API répond 404, on essaie le second chemin.
  try {
    return await qf(`/recitations/${recId}/by_chapter/${surah}`);
  } catch (_e) {
    return await qf(`/resources/recitations/${recId}/by_chapter/${surah}`);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const url = new URL(req.url);
    const surah = parseInt(url.searchParams.get("surah") ?? "", 10);
    if (!(surah >= 1 && surah <= 114)) return json({ error: "bad_surah" }, 400);

    const cached = surahCache.get(surah);
    if (cached && Date.now() - cached.t < 3600_000) return json(cached.body);

    const rec = await getReciter();
    const j = await getSurahAudio(surah, rec.id);
    const audio = (j.audio_files ?? []).map((a: any) => ({
      verse: String(a.verse_key),
      url: /^https?:\/\//.test(String(a.url)) ? String(a.url) : AUDIO_BASE + String(a.url),
    }));
    const body = { reciter: rec.name, audio };
    surahCache.set(surah, { t: Date.now(), body });
    return json(body);
  } catch (e) {
    return json({ error: String(e) }, 502);
  }
});
