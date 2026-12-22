import { loadLiveNetlifySchedule } from './_lib/liveSchedule.ts';

interface NetlifyResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export async function handler(): Promise<NetlifyResponse> {
  try {
    const data = await loadLiveNetlifySchedule();
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=30, s-maxage=30, stale-while-revalidate=60',
        'X-Content-Type-Options': 'nosniff',
      },
      body: JSON.stringify(data),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        error: err instanceof Error ? err.message : 'Gagal memuat jadwal dari Google Sheets.',
      }),
    };
  }
}
