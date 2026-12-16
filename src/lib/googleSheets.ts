// Sinkron satu arah app -> Google Sheets, tanpa server dan tanpa library.
// Token Google hanya disimpan di memori tab ini (hilang saat halaman dimuat ulang).
import { TX_HEADER, TX_MONEY, type SheetTab } from '@/utils/sheets'

export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''
const SCOPE = 'https://www.googleapis.com/auth/drive.file'
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets'

interface TokenResponse {
  access_token?: string
  expires_in?: number
  error?: string
}
interface GoogleOAuth2 {
  initTokenClient(cfg: {
    client_id: string
    scope: string
    callback: (r: TokenResponse) => void
    error_callback?: (e: { type: string }) => void
  }): { requestAccessToken(o?: { prompt?: string }): void }
  hasGrantedAllScopes(r: TokenResponse, ...scopes: string[]): boolean
  revoke(token: string, done?: () => void): void
}
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth2 } }
  }
}

/** code 'gone' = Sheet sudah dihapus/di tempat sampah; 'auth' = token habis. */
export class SheetsError extends Error {
  constructor(
    message: string,
    public code: 'gone' | 'auth' | 'other' = 'other',
  ) {
    super(message)
  }
}

let scriptPromise: Promise<void> | null = null
export function loadGoogleScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      scriptPromise = null
      s.remove()
      reject(new SheetsError('Layanan Google gagal dimuat.'))
    }
    document.head.appendChild(s)
  })
  return scriptPromise
}

let token: { value: string; expiresAt: number } | null = null

/**
 * Panggil langsung di dalam handler klik, sebelum `await` apa pun,
 * supaya popup Google tidak diblokir browser.
 */
export function getToken(): Promise<string> {
  if (token && Date.now() < token.expiresAt) return Promise.resolve(token.value)
  const oauth2 = window.google?.accounts?.oauth2
  if (!oauth2) {
    return Promise.reject(
      new SheetsError('Layanan Google belum termuat. Periksa internet, lalu coba lagi.'),
    )
  }
  return new Promise((resolve, reject) => {
    oauth2
      .initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: SCOPE,
        callback: (r) => {
          if (r.error || !r.access_token) {
            reject(new SheetsError('Izin Google ditolak.'))
          } else if (!oauth2.hasGrantedAllScopes(r, SCOPE)) {
            reject(new SheetsError('Izin akses Google Drive tidak dicentang. Coba lagi dan centang izinnya.'))
          } else {
            const ttl = (r.expires_in ?? 3600) - 60
            token = { value: r.access_token, expiresAt: Date.now() + ttl * 1000 }
            resolve(token.value)
          }
        },
        error_callback: (e) =>
          reject(
            new SheetsError(
              e.type === 'popup_failed_to_open'
                ? 'Popup Google diblokir browser. Izinkan popup untuk situs ini, lalu coba lagi.'
                : 'Jendela masuk Google ditutup sebelum selesai.',
            ),
          ),
      })
      .requestAccessToken({ prompt: '' })
  })
}

/** Lupakan token dan cabut izinnya di Google. */
export function forgetToken(): void {
  if (token) window.google?.accounts?.oauth2?.revoke(token.value)
  token = null
}

async function api<T>(accessToken: string, url: string, init: RequestInit = {}): Promise<T> {
  if (navigator.onLine === false) throw new SheetsError('Tidak ada koneksi internet.')
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    })
  } catch {
    throw new SheetsError('Tidak bisa menghubungi Google. Periksa koneksi internet.')
  }
  if (res.status === 401) {
    token = null
    throw new SheetsError('Sesi Google sudah habis. Klik tombolnya lagi untuk masuk ulang.', 'auth')
  }
  if (res.status === 404) throw new SheetsError('Sheet tidak ditemukan.', 'gone')
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
    const msg = body?.error?.message
    throw new SheetsError(`Google menolak permintaan (${res.status})${msg ? `: ${msg}` : ''}`)
  }
  return (await res.json()) as T
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })
const a1 = (title: string) => `'${title.replace(/'/g, "''")}'`

export async function createSpreadsheet(
  accessToken: string,
  title: string,
  tabTitles: string[],
): Promise<string> {
  const r = await api<{ spreadsheetId: string }>(
    accessToken,
    SHEETS,
    post({
      properties: { title, locale: 'id_ID' },
      sheets: tabTitles.map((t) => ({ properties: { title: t } })),
    }),
  )
  return r.spreadsheetId
}

const rgb = (red: number, green: number, blue: number) => ({ red, green, blue })
const RUPIAH = '"Rp"#,##0;-"Rp"#,##0'

/** Tampilan tabel: judul tebal & beku, baris belang, filter, format rupiah, lebar kolom. */
function formatRequests(sheetId: number, index: number, tab: SheetTab, bandedIds: number[]) {
  const columns = tab.values[0].length
  const range = {
    sheetId,
    startRowIndex: 0,
    endRowIndex: Math.max(tab.values.length, 2),
    startColumnIndex: 0,
    endColumnIndex: columns,
  }
  const widths = tab.values[0].map((_, col) => {
    const chars = tab.values.reduce((max, row) => {
      const v = row[col]
      const text = typeof v === 'number' ? v.toLocaleString('id-ID') : String(v ?? '')
      return Math.max(max, text.length)
    }, 0)
    return Math.min(360, Math.max(90, chars * 7 + 40))
  })
  return [
    {
      updateSheetProperties: {
        properties: { sheetId, index, gridProperties: { frozenRowCount: 1 } },
        fields: 'index,gridProperties.frozenRowCount',
      },
    },
    ...bandedIds.map((bandedRangeId) => ({ deleteBanding: { bandedRangeId } })),
    {
      addBanding: {
        bandedRange: {
          range,
          rowProperties: {
            headerColor: rgb(0.98, 0.89, 0.38),
            firstBandColor: rgb(1, 1, 1),
            secondBandColor: rgb(0.96, 0.96, 0.95),
          },
        },
      },
    },
    {
      repeatCell: {
        range: { ...range, endRowIndex: 1 },
        cell: { userEnteredFormat: { textFormat: { bold: true } } },
        fields: 'userEnteredFormat.textFormat.bold',
      },
    },
    ...(tab.money ?? []).map((col) => ({
      repeatCell: {
        range: { ...range, startRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
        cell: { userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: RUPIAH } } },
        fields: 'userEnteredFormat.numberFormat',
      },
    })),
    { setBasicFilter: { filter: { range } } },
    ...widths.map((pixelSize, col) => ({
      updateDimensionProperties: {
        range: { sheetId, dimension: 'COLUMNS', startIndex: col, endIndex: col + 1 },
        properties: { pixelSize },
        fields: 'pixelSize',
      },
    })),
  ]
}

/**
 * Tulis ulang tab buatan app. Tulis dulu, baru bersihkan baris sisa di bawahnya,
 * supaya kalau gagal di tengah Sheet tidak tertinggal kosong.
 */
export async function writeTabs(
  accessToken: string,
  spreadsheetId: string,
  tabs: SheetTab[],
): Promise<void> {
  const file = await api<{ trashed?: boolean }>(
    accessToken,
    `https://www.googleapis.com/drive/v3/files/${spreadsheetId}?fields=trashed`,
  )
  if (file.trashed) throw new SheetsError('Sheet ada di tempat sampah Google Drive.', 'gone')

  type Props = { sheetId: number; title: string; gridProperties?: { rowCount?: number } }
  const meta = await api<{
    sheets: { properties: Props; bandedRanges?: { bandedRangeId: number }[] }[]
  }>(
    accessToken,
    `${SHEETS}/${spreadsheetId}?fields=sheets(properties(sheetId,title,gridProperties.rowCount),bandedRanges.bandedRangeId)`,
  )
  const existing = new Map(meta.sheets.map((s) => [s.properties.title, s.properties]))
  const banded = new Map(
    meta.sheets.map((s) => [s.properties.sheetId, (s.bandedRanges ?? []).map((b) => b.bandedRangeId)]),
  )

  // Tab tahun yang transaksinya sudah habis (void/pindah tanggal) dikosongkan, bukan dibiarkan basi.
  const stale = [...existing.keys()].filter(
    (title) => /^Transaksi \d{4}$/.test(title) && !tabs.some((t) => t.title === title),
  )
  tabs = [...tabs, ...stale.map((title) => ({ title, values: [TX_HEADER], money: TX_MONEY }))]

  // Pastikan jumlah baris tab cukup (bawaan Google 1000) + 1 baris untuk area bersih-bersih.
  const requests: unknown[] = []
  for (const t of tabs) {
    const need = t.values.length + 1
    const p = existing.get(t.title)
    if (!p) {
      requests.push({
        addSheet: { properties: { title: t.title, gridProperties: { rowCount: Math.max(need, 1000) } } },
      })
    } else if ((p.gridProperties?.rowCount ?? 0) < need) {
      requests.push({
        updateSheetProperties: {
          properties: { sheetId: p.sheetId, gridProperties: { rowCount: need } },
          fields: 'gridProperties.rowCount',
        },
      })
    }
  }
  if (requests.length) {
    const res = await api<{ replies?: { addSheet?: { properties: Props } }[] }>(
      accessToken,
      `${SHEETS}/${spreadsheetId}:batchUpdate`,
      post({ requests }),
    )
    for (const r of res.replies ?? []) {
      if (r.addSheet) existing.set(r.addSheet.properties.title, r.addSheet.properties)
    }
  }

  await api(
    accessToken,
    `${SHEETS}/${spreadsheetId}/values:batchUpdate`,
    post({
      valueInputOption: 'RAW', // teks berawalan "=" tetap teks, bukan rumus
      data: tabs.map((t) => ({ range: `${a1(t.title)}!A1`, values: t.values })),
    }),
  )
  await api(
    accessToken,
    `${SHEETS}/${spreadsheetId}/values:batchClear`,
    post({ ranges: tabs.map((t) => `${a1(t.title)}!A${t.values.length + 1}:Z`) }),
  )
  await api(
    accessToken,
    `${SHEETS}/${spreadsheetId}:batchUpdate`,
    post({
      requests: tabs.flatMap((t, index) => {
        const id = existing.get(t.title)?.sheetId
        return id === undefined ? [] : formatRequests(id, index, t, banded.get(id) ?? [])
      }),
    }),
  )
}

export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`
