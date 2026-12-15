import { useEffect, useRef, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import './Beranda.css'

const KELUAR = [
  3.025, 3.339, 3.225, 3.44, 3.025, 3.24, 3.324, 3.44, 3.025, 3.24, 3.225,
  3.44,
]
const MASUK_PRIBADI = [
  7.075, 7.9, 7.075, 8.2, 7.075, 9.1, 7.075, 8.2, 7.075, 7.9, 7.075, 9.4,
]
const MASUK_BISNIS = [
  7.15, 8.05, 8.95, 7.15, 8.05, 8.95, 7.15, 8.05, 8.95, 7.15, 8.05, 10.28,
]

function buildLinePath(values: number[]): string {
  return (
    'M' +
    values.map((v, i) => `${54 + i * 44} ${300 - v * 20}`).join('L')
  )
}

const GARIS_PRIBADI = buildLinePath(MASUK_PRIBADI)
const GARIS_BISNIS = buildLinePath(MASUK_BISNIS)

function cssVars(vars: Record<string, string>): CSSProperties {
  return vars as CSSProperties
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

interface CoinState {
  x: number
  y: number
  vx: number
  vy: number
  a: number
  w: number
}

export default function Beranda() {
  const { enterDemo } = useAuth()
  const topRef = useRef<HTMLDivElement>(null)
  const trayRef = useRef<HTMLDivElement>(null)
  const coinsRef = useRef<HTMLDivElement>(null)

  const handleDemo = () => {
    try {
      localStorage.setItem('keuanganku-active-ws', 'demo-business')
    } catch {
      /* ignore */
    }
    enterDemo()
  }

  const scrollToTop = () => {
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth'
    topRef.current?.scrollIntoView({ behavior, block: 'start' })
  }

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id)
    if (!el) return
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth'
    el.scrollIntoView({ behavior, block: 'start' })
  }

  // Koin jatuh saat wadahnya terlihat: gravitasi, pantulan, tabrakan, menggelinding, lalu berhenti.
  useEffect(() => {
    const wadah = coinsRef.current
    const tray = trayRef.current
    if (!wadah || !tray) return

    const els = Array.from(wadah.children) as SVGElement[]
    if (prefersReducedMotion()) {
      wadah.classList.remove('jatuh')
      els.forEach((el) => {
        el.style.transform = ''
      })
      return
    }

    let disposed = false
    let W = 0
    let H = 0
    let R = 0
    let koin: CoinState[] = []
    let jalan = 0
    let tenang = 0
    let lalu = 0

    const ukur = () => {
      W = tray.clientWidth
      H = tray.clientHeight
      R = W * 0.08
    }

    const gambar = () => {
      koin.forEach((k, i) => {
        const el = els[i]
        if (el) {
          el.style.transform = `translate(${k.x - R}px,${k.y - R}px) rotate(${k.a}rad)`
        }
      })
    }

    const langkah = (dt: number) => {
      for (const k of koin) {
        k.vy += 2600 * dt
        k.x += k.vx * dt
        k.y += k.vy * dt
        k.a += k.w * dt
        if (k.x < R) {
          k.x = R
          k.vx = Math.abs(k.vx) * 0.5
        }
        if (k.x > W - R) {
          k.x = W - R
          k.vx = -Math.abs(k.vx) * 0.5
        }
        if (k.y > H - R) {
          k.y = H - R
          k.vy = k.vy > 90 ? -k.vy * 0.42 : 0
          const slip = k.vx - k.w * R
          k.vx -= slip * 0.07
          k.w += (slip * 0.14) / R // gesekan lantai jadi putaran
          k.vx *= 1 - 0.9 * dt
          k.w *= 1 - 0.9 * dt
        }
      }
      for (let i = 0; i < koin.length; i++) {
        for (let j = i + 1; j < koin.length; j++) {
          const a = koin[i]
          const b = koin[j]
          const dx = b.x - a.x
          const dy = b.y - a.y
          const d = Math.hypot(dx, dy) || 1
          const tumpuk = 2 * R - d
          if (tumpuk <= 0) continue
          const nx = dx / d
          const ny = dy / d
          const v = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny
          a.x -= (nx * tumpuk) / 2
          a.y -= (ny * tumpuk) / 2
          b.x += (nx * tumpuk) / 2
          b.y += (ny * tumpuk) / 2
          if (v < 0) {
            const J = (-(v < -90 ? 1.4 : 1) * v) / 2
            a.vx -= J * nx
            a.vy -= J * ny
            b.vx += J * nx
            b.vy += J * ny
          }
        }
      }
    }

    const bingkai = (t: number) => {
      if (disposed) return
      const dt = Math.min((t - lalu) / 1000, 0.033)
      lalu = t
      for (let i = 0; i < 4; i++) langkah(dt / 4)
      gambar()
      tenang = koin.every((k) => k.y > R && Math.hypot(k.vx, k.vy) < 14)
        ? tenang + 1
        : 0
      jalan = tenang < 30 ? requestAnimationFrame(bingkai) : 0
    }

    const bangun = () => {
      tenang = 0
      if (!jalan && !disposed) {
        lalu = performance.now()
        jalan = requestAnimationFrame(bingkai)
      }
    }

    const jatuhkan = () => {
      if (disposed) return
      ukur()
      wadah.classList.add('jatuh')
      const urut = els.map((_, i) => i).sort(() => Math.random() - 0.5)
      koin = els.map((_, i) => ({
        x:
          R +
          ((W - 2 * R) * (i + 0.5)) / els.length +
          (Math.random() - 0.5) * R,
        y: -R * (1.2 + urut[i] * 1.5),
        vx: (Math.random() - 0.5) * 260,
        vy: 0,
        a: Math.random() * 6,
        w: (Math.random() - 0.5) * 8,
      }))
      gambar()
      bangun()
    }

    const observer = new IntersectionObserver(
      ([e], o) => {
        if (e?.isIntersecting) {
          o.disconnect()
          jatuhkan()
        }
      },
      { threshold: 0.45 },
    )
    observer.observe(tray)

    const handleResize = () => {
      if (!koin.length || disposed) return
      const w = W
      ukur()
      const scale = w > 0 ? W / w : 1
      koin.forEach((k) => {
        k.x *= scale
        k.y = Math.min(k.y, H - R)
      })
      gambar()
      bangun()
    }
    window.addEventListener('resize', handleResize)

    return () => {
      disposed = true
      if (jalan) cancelAnimationFrame(jalan)
      observer.disconnect()
      window.removeEventListener('resize', handleResize)
      wadah.classList.remove('jatuh')
      els.forEach((el) => {
        el.style.transform = ''
      })
    }
  }, [])

  return (
    <div ref={topRef} className="beranda">
      <header>
        <div className="rail">
          <button type="button" className="logo" onClick={scrollToTop}>
            <svg viewBox="0 0 26 28" aria-hidden="true">
              <path d="M7 0h12v12H7z" fill="#fae261" />
              <path d="M0 7h26v8a13 13 0 0 1-26 0z" fill="#2a0f14" />
            </svg>
            KeuanganKu
          </button>
          <nav className="keys" aria-label="Utama">
            <button type="button" onClick={() => scrollToSection('pribadi')}>
              <i style={cssVars({ '--c': 'var(--rose)' })} />
              Pribadi
            </button>
            <button type="button" onClick={() => scrollToSection('bisnis')}>
              <i style={cssVars({ '--c': 'var(--blue)' })} />
              Bisnis
            </button>
            <button type="button" onClick={() => scrollToSection('pengadaan')}>
              <i style={cssVars({ '--c': 'var(--violet)' })} />
              Pengadaan
            </button>
            <button type="button" onClick={() => scrollToSection('mulai')}>
              <i style={cssVars({ '--c': 'var(--leaf)' })} />
              Cara pakai
            </button>
            <button type="button" onClick={() => scrollToSection('tanya')}>
              <i style={cssVars({ '--c': 'var(--peach)' })} />
              Tanya jawab
            </button>
          </nav>
          <Link className="quiet" to="/login">
            Masuk
          </Link>
          <button type="button" className="pill lemon" onClick={handleDemo}>
            Coba demo
            <i className="tri" aria-hidden="true" />
          </button>
        </div>
      </header>

      <main>
        <section className="hero paper">
          <div className="rail">
            <div>
              <h1>
                <span className="line">
                  Uang usaha,{' '}
                  <span style={{ whiteSpace: 'nowrap' }}>uang jajan.</span>
                </span>
                <span className="line">
                  Beda <span className="mark">saku</span>.
                </span>
              </h1>
              <p>
                Gaji dan kos di satu saku. Omzet, stok, dan belanja ke vendor di
                saku lain. KeuanganKu mencatat dua-duanya, jadi Anda tahu
                usahanya memang untung atau selama ini ditalangi gaji.
              </p>
              <button
                type="button"
                className="hero-pill"
                onClick={handleDemo}
              >
                Coba demo
                <i className="tri" aria-hidden="true" />
              </button>
              <div className="stats">
                <div>
                  <b>2 saku</b>catatannya terpisah
                </div>
                <div>
                  <b>0 formulir</b>untuk buka demo
                </div>
                <div>
                  <b>6 tahap</b>belanja, dari minta sampai lunas
                </div>
              </div>
            </div>
            <div
              className="scene"
              role="img"
              aria-label="Dua saku. Saku pribadi berisi catatan gaji dan kos, saku bisnis berisi catatan jual beras dan beli pupuk. Sisa Desember: pribadi Rp5.960.000, bisnis Rp4.035.000."
            >
              <div className="slip s1">
                Gaji<strong className="up">+6.800.000</strong>
              </div>
              <div className="slip s2">
                Kos<strong className="down">−1.250.000</strong>
              </div>
              <div className="slip s3">
                Jual beras<strong className="up">+4.200.000</strong>
              </div>
              <div className="slip s4">
                Beli pupuk<strong className="down">−2.565.000</strong>
              </div>
              <div className="pocket p1">
                <b>Pribadi</b>
              </div>
              <div className="pocket p2">
                <b>Bisnis</b>
              </div>
              <div className="card">
                <span className="badge">2</span>Sisa Desember
                <dl>
                  <dt>Pribadi</dt>
                  <dd>Rp5.960.000</dd>
                  <dt>Bisnis</dt>
                  <dd>Rp4.035.000</dd>
                </dl>
              </div>
            </div>
          </div>
        </section>

        <section className="rail" style={{ marginTop: 60 }}>
          <div className="lead">
            <h2>Omzetnya besar. Kok uangnya habis?</h2>
            <p>
              Sering kali bukan karena rugi. Kos terbayar dari kas usaha, pupuk
              terbeli dari gaji, lalu di akhir bulan tidak ada yang ingat siapa
              berutang ke siapa. Pisahkan sakunya, dan jawabannya kelihatan.
            </p>
          </div>
          <div className="duo">
            <div>
              <span className="tagk">
                <i style={cssVars({ '--c': 'var(--rose)' })} />
                Saku pribadi
              </span>
              <h3>Buat hidup Anda</h3>
              <dl className="sum">
                <dt>Masuk di Desember</dt>
                <dd className="up">+9.400.000</dd>
                <dt>Keluar</dt>
                <dd className="down">−3.440.000</dd>
                <dt className="t">Sisa</dt>
                <dd className="t">Rp5.960.000</dd>
              </dl>
              <ul>
                <li>Gaji, bonus, dan kerja sampingan</li>
                <li>Kos, makan, tagihan, sampai ngopi</li>
                <li>Kategori dengan nama buatan Anda</li>
                <li>Sisa bulan lalu terbawa otomatis</li>
              </ul>
            </div>
            <div>
              <span className="tagk">
                <i style={cssVars({ '--c': 'var(--blue)' })} />
                Saku bisnis
              </span>
              <h3>Buat usaha Anda</h3>
              <dl className="sum">
                <dt>Masuk di Desember</dt>
                <dd className="up">+10.280.000</dd>
                <dt>Keluar</dt>
                <dd className="down">−6.245.000</dd>
                <dt className="t">Sisa</dt>
                <dd className="t">Rp4.035.000</dd>
              </dl>
              <ul>
                <li>Nota dan invoice untuk pelanggan</li>
                <li>Belanja ke vendor, dari minta sampai lunas</li>
                <li>Stok barang dan kapan harus pesan lagi</li>
                <li>Batas belanja tiap kategori</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="rail block" id="pengadaan">
          <span className="tab">Pengadaan</span>
          <div className="buy">
            <div className="lead">
              <h2>
                Datang sembilan, jangan bayar{' '}
                <span className="mark">sepuluh</span>.
              </h2>
              <p>
                Setiap belanja ke vendor lewat enam tahap, dan tiap tahap
                meninggalkan jejak: siapa yang minta, siapa yang setuju, apa yang
                datang, berapa yang ditagih. Ini contoh satu pembelian pupuk.
              </p>
            </div>
            <ol className="flow">
              <li>
                <span className="mark" style={cssVars({ '--m': 'var(--blue)' })}>
                  Minta
                </span>
                <b>10 sak urea</b>
                <p>Pak Agus meminta, Budi Santoso menyetujui.</p>
              </li>
              <li>
                <span
                  className="mark"
                  style={cssVars({ '--m': 'var(--peach)' })}
                >
                  Bandingkan
                </span>
                <b>Rp2.850.000</b>
                <p>Vendor satunya Rp3.000.000.</p>
              </li>
              <li>
                <span className="mark">Pesan</span>
                <b>10 sak</b>
                <p>Surat pesanan terbit, siap dicetak.</p>
              </li>
              <li>
                <span className="mark" style={cssVars({ '--m': 'var(--rose)' })}>
                  Terima
                </span>
                <b>9 sak</b>
                <p>Satu robek, dikembalikan.</p>
              </li>
              <li>
                <span className="mark" style={cssVars({ '--m': '#b9aef5' })}>
                  Cocokkan
                </span>
                <b>9 = 9</b>
                <p>Yang ditagih sama dengan yang datang.</p>
              </li>
              <li>
                <span className="mark" style={cssVars({ '--m': 'var(--mint)' })}>
                  Bayar
                </span>
                <b>Rp2.565.000</b>
                <p>Langsung tercatat di pengeluaran.</p>
              </li>
            </ol>
            <div className="two">
              <div className="cell">
                <h3>Beda Rp5.000 per botol pun ditahan.</h3>
                <p>
                  Tagihan yang tidak sama dengan pesanan belum bisa dibayar
                  sampai ada yang menyetujui selisihnya dan menulis alasannya.
                </p>
                <div className="mini">
                  <div className="r">
                    <span>Harga di pesanan</span>
                    <span>110.000</span>
                  </div>
                  <div className="r">
                    <span>Harga di tagihan</span>
                    <span>115.000</span>
                  </div>
                  <div className="r">
                    <span>Selisih untuk 8 botol</span>
                    <b className="down">+40.000</b>
                  </div>
                  <div className="r">
                    <b>Hasil</b>
                    <span className="stop">Ditahan</span>
                  </div>
                </div>
              </div>
              <div className="cell">
                <h3>Yang ini langsung ditolak.</h3>
                <p>
                  Aturannya dijaga aplikasi, jadi Anda tidak perlu jadi orang
                  galaknya.
                </p>
                <ul className="no">
                  <li>Yang meminta, menyetujui sendiri</li>
                  <li>Nomor tagihan vendor dipakai dua kali</li>
                  <li>Barang diterima lebih banyak dari pesanan</li>
                  <li>Satu penawaran tanpa alasan tertulis</li>
                </ul>
              </div>
            </div>
            <div className="two">
              <div className="cell">
                <h3>Belanja punya batas, biar tidak kebablasan.</h3>
                <p>
                  Tetapkan pagu per kategori untuk setahun. Kalau lewat, tandanya
                  langsung kelihatan.
                </p>
                <div className="mini">
                  <div className="r">
                    <b>Pupuk dan bibit</b>
                    <span className="down">Lewat Rp635.000</span>
                  </div>
                  <div className="gauge" style={{ margin: '8px 0 12px' }}>
                    <i
                      style={cssVars({ '--w': '100%', '--c': 'var(--peach)' })}
                    />
                  </div>
                  <div className="r">
                    <span>Terpakai dan dipesan</span>
                    <span>Rp6.635.000</span>
                  </div>
                  <div className="r">
                    <span>Pagu setahun</span>
                    <span>Rp6.000.000</span>
                  </div>
                </div>
              </div>
              <div className="cell">
                <h3>Nawar berhasil? Ada angkanya.</h3>
                <p>
                  Harga beli dibandingkan dengan harga acuan Anda. Ketepatan
                  kirim tiap vendor juga dihitung.
                </p>
                <div className="mini">
                  <div className="r">
                    <span>Hemat dari harga acuan</span>
                    <b className="up">Rp340.000</b>
                  </div>
                  <div className="r">
                    <span>Kiriman tepat waktu</span>
                    <b>5 dari 5</b>
                  </div>
                  <div className="r">
                    <span>Pesanan yang belum dibayar</span>
                    <b>Rp7.830.000</b>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <div className="paper">
          <div className="rail">
            <div className="sparks">
              <i
                style={{ width: 14, height: 14, left: '2%', top: '10%' }}
                aria-hidden="true"
              />
              <i
                style={{
                  width: 8,
                  height: 8,
                  left: '8%',
                  top: '62%',
                  opacity: 0.7,
                }}
                aria-hidden="true"
              />
              <i
                style={{
                  width: 10,
                  height: 10,
                  right: '3%',
                  top: '4%',
                  opacity: 0.8,
                }}
                aria-hidden="true"
              />
              <i
                style={{ width: 14, height: 14, right: '7%', top: '70%' }}
                aria-hidden="true"
              />
              <i
                style={{ width: 6, height: 6, right: 0, top: '44%' }}
                aria-hidden="true"
              />
              <h2>Berhenti mengira-ngira.</h2>
              <p>Empat hal yang biasanya dijawab pakai perasaan.</p>
            </div>

            <section className="chap" id="pribadi">
              <div className="txt">
                <span className="tagk">
                  <i style={cssVars({ '--c': 'var(--rose)' })} />
                  Saku pribadi
                </span>
                <h2>Gaji cuma lewat? Lihat lewat mana.</h2>
                <p>
                  Tiap pengeluaran punya kategori. Di contoh ini kos mengambil
                  36% dan makan 22%. Ngopi, yang selalu disalahkan, cuma 7%.
                </p>
              </div>
              <div
                className="art"
                style={cssVars({ '--a': 'var(--pink)', '--b': 'var(--butter)' })}
              >
                <div className="sheet">
                  <h4>Keluar di Desember</h4>
                  <div className="bar">
                    Kos
                    <i style={cssVars({ '--w': '100%' })} />
                    <em>36%</em>
                  </div>
                  <div className="bar">
                    Makan
                    <i style={cssVars({ '--w': '61%' })} />
                    <em>22%</em>
                  </div>
                  <div className="bar">
                    Tagihan
                    <i style={cssVars({ '--w': '40%' })} />
                    <em>14%</em>
                  </div>
                  <div className="bar">
                    Belanja
                    <i style={cssVars({ '--w': '27%' })} />
                    <em>10%</em>
                  </div>
                  <div className="bar">
                    Hiburan
                    <i
                      style={cssVars({ '--w': '18%', '--c': 'var(--lemon)' })}
                    />
                    <em>7%</em>
                  </div>
                  <div className="bar">
                    Transport
                    <i style={cssVars({ '--w': '17%' })} />
                    <em>6%</em>
                  </div>
                  <div style={{ height: 56 }} />
                </div>
                <div
                  className="card"
                  style={{ right: '4%', bottom: 34, width: 212 }}
                >
                  Nonton dan ngopi<strong>Rp225.000</strong>
                  <span className="badge">7%</span>
                </div>
              </div>
            </section>

            <section className="chap rev" id="bisnis">
              <div className="txt">
                <span className="tagk">
                  <i style={cssVars({ '--c': 'var(--blue)' })} />
                  Saku bisnis
                </span>
                <h2>Uang diterima, nota sudah jadi.</h2>
                <p>
                  Tulis barangnya, isi uang yang diterima, kembaliannya
                  terhitung. Pemasukannya ikut tercatat, jadi Anda tidak menulis
                  hal yang sama dua kali.
                </p>
              </div>
              <div
                className="art"
                style={cssVars({ '--a': 'var(--blue)', '--b': 'var(--leaf)' })}
              >
                <div className="notawrap">
                  <div className="sheet nota">
                    <h4 style={{ marginBottom: 2 }}>
                      PT Tani Makmur Sejahtera
                    </h4>
                    <small>Kediri · NT-2612-003</small>
                    <hr />
                    <div>
                      <span>
                        Bibit Padi Inpari 32<small>8 × 75.000</small>
                      </span>
                      <span>600.000</span>
                    </div>
                    <div>
                      <span>
                        Pestisida Organik 1 L<small>3 × 120.000</small>
                      </span>
                      <span>360.000</span>
                    </div>
                    <hr />
                    <div>
                      <b>Total</b>
                      <b>960.000</b>
                    </div>
                    <div>
                      <span>Tunai</span>
                      <span>1.000.000</span>
                    </div>
                    <div style={{ height: 40 }} />
                  </div>
                </div>
                <div
                  className="card"
                  style={{ left: '8%', bottom: 30, width: 196 }}
                >
                  Kembalian<strong>Rp40.000</strong>
                  <span className="badge">✓</span>
                </div>
              </div>
            </section>

            <section className="chap">
              <div className="txt">
                <span className="tagk">
                  <i style={cssVars({ '--c': 'var(--rose)' })} />
                  Saku pribadi
                </span>
                <h2>Bulan ini lebih hemat, atau cuma perasaan?</h2>
                <p>
                  Bandingkan per bulan, per tahun, atau rentang tanggal pilihan
                  Anda. Grafiknya tidak bisa dibujuk.
                </p>
              </div>
              <div
                className="art"
                style={cssVars({
                  '--a': 'var(--peach)',
                  '--b': 'var(--violet)',
                })}
              >
                <div className="sheet">
                  <h4>Pengeluaran tiap bulan</h4>
                  <svg
                    viewBox="0 0 292 200"
                    role="img"
                    aria-label="Pengeluaran bulanan Januari sampai Desember, antara Rp3,0 juta dan Rp3,4 juta."
                  >
                    <g fill="#ffab8d">
                      {KELUAR.map((v, i) => (
                        <rect
                          key={i}
                          x={i * 24.8}
                          y={176 - v * 46}
                          width={17}
                          height={v * 46}
                          fill={i === 11 ? '#2a0f14' : undefined}
                        />
                      ))}
                    </g>
                    <line
                      x1="0"
                      x2="292"
                      y1="176"
                      y2="176"
                      stroke="#dfe0de"
                    />
                    <g fontSize="13" fill="#544145">
                      <text x="0" y="195">
                        Jan
                      </text>
                      <text x="290" y="195" textAnchor="end">
                        Des
                      </text>
                    </g>
                  </svg>
                  <div style={{ height: 40 }} />
                </div>
                <div
                  className="card"
                  style={{ left: '3%', bottom: 34, width: 222 }}
                >
                  Dibanding November<strong>Naik Rp215.000</strong>
                  <span className="badge">↑</span>
                </div>
              </div>
            </section>

            <section className="chap rev">
              <div className="txt">
                <span className="tagk">
                  <i style={cssVars({ '--c': 'var(--blue)' })} />
                  Saku bisnis
                </span>
                <h2>Tahu stok menipis sebelum pelanggan yang bilang.</h2>
                <p>
                  Beri batas minimum untuk tiap barang. Begitu stoknya menyentuh
                  batas, barang itu masuk daftar pesan ulang.
                </p>
              </div>
              <div
                className="art"
                style={cssVars({ '--a': 'var(--mint)', '--b': 'var(--pink)' })}
              >
                <div className="sheet">
                  <h4>Barang di gudang</h4>
                  <div className="item">
                    <p>
                      <b>Pupuk Urea</b>14 sak, batas 10
                    </p>
                    <div className="gauge">
                      <i
                        style={cssVars({ '--w': '70%', '--c': 'var(--mint)' })}
                      />
                    </div>
                  </div>
                  <div className="item">
                    <p>
                      <b>Pupuk NPK</b>9 sak, batas 12
                    </p>
                    <div className="gauge">
                      <i
                        style={cssVars({ '--w': '38%', '--c': 'var(--peach)' })}
                      />
                    </div>
                  </div>
                  <div className="item">
                    <p>
                      <b>Pestisida Organik</b>8 botol, batas 10
                    </p>
                    <div className="gauge">
                      <i
                        style={cssVars({ '--w': '40%', '--c': 'var(--peach)' })}
                      />
                    </div>
                  </div>
                  <div className="item">
                    <p>
                      <b>Sprayer Elektrik</b>3 unit, batas 5
                    </p>
                    <div className="gauge">
                      <i
                        style={cssVars({ '--w': '30%', '--c': 'var(--peach)' })}
                      />
                    </div>
                  </div>
                  <div style={{ height: 44 }} />
                </div>
                <div
                  className="card"
                  style={{ right: '4%', bottom: 20, width: 206 }}
                >
                  Waktunya pesan lagi<strong>3 barang</strong>
                  <span className="badge">3</span>
                </div>
              </div>
            </section>
          </div>
        </div>

        <section className="rail block" id="mulai">
          <span className="tab">Cara pakai</span>
          <div className="steps">
            <div>
              <h2>Tidak perlu paham akuntansi.</h2>
              <p>
                Kalau Anda bisa menulis “makan siang, 25 ribu”, Anda sudah bisa
                memakainya.
              </p>
              <button
                type="button"
                className="pill lemon"
                onClick={handleDemo}
              >
                Coba demo
                <i className="tri" aria-hidden="true" />
              </button>
            </div>
            <ol>
              <li>
                <svg viewBox="0 0 56 56" aria-hidden="true">
                  <path
                    d="M26 14h4v12h12v4H30v12h-4V30H14v-4h12z"
                    fill="#ffab8d"
                  />
                </svg>
                <span
                  className="mark"
                  style={cssVars({ '--m': 'var(--peach)' })}
                >
                  Catat
                </span>
                <p>
                  Isi nominal, pilih kategori, simpan. Selesai sebelum
                  kembaliannya masuk dompet.
                </p>
              </li>
              <li>
                <svg viewBox="0 0 56 56" aria-hidden="true">
                  <path
                    d="M14 30h7v12h-7zM25 22h7v20h-7zM36 14h7v28h-7z"
                    fill="#fc7ec7"
                  />
                </svg>
                <span className="mark" style={cssVars({ '--m': 'var(--rose)' })}>
                  Pantau
                </span>
                <p>
                  Buka dashboard, lihat yang masuk, yang keluar, dan sisanya.
                </p>
              </li>
              <li>
                <svg viewBox="0 0 56 56" aria-hidden="true">
                  <path
                    d="M16 12h24v32l-4-4-4 4-4-4-4 4-4-4-4 4z"
                    fill="#70d692"
                  />
                  <path d="M21 20h14v3H21zM21 27h14v3H21z" fill="#2a0f14" />
                </svg>
                <span className="mark" style={cssVars({ '--m': 'var(--mint)' })}>
                  Cetak
                </span>
                <p>
                  Nota untuk pelanggan. Laporan Excel, PDF, atau Word untuk
                  arsip Anda.
                </p>
              </li>
            </ol>
          </div>
        </section>

        <section className="rail block lead" id="tanya">
          <h2>Sebelum Anda tanya</h2>
          <div>
            <details name="faq" open>
              <summary>Harus punya usaha dulu?</summary>
              <p>
                Tidak. Saku pribadi bisa dipakai sendiri. Saku bisnis tinggal
                diaktifkan kalau nanti perlu.
              </p>
            </details>
            <details name="faq">
              <summary>Catatan lama saya di Excel</summary>
              <p>
                Bisa dibawa. Unduh templatnya, pindahkan catatan Anda ke sana,
                lalu impor sebagai Excel atau CSV.
              </p>
            </details>
            <details name="faq">
              <summary>Kalau salah catat?</summary>
              <p>
                Batalkan dan tulis alasannya. Catatan itu tetap terlihat, tetapi
                tidak ikut dihitung.
              </p>
            </details>
            <details name="faq">
              <summary>Demonya aman diutak-atik?</summary>
              <p>
                Silakan diacak-acak. Isinya fiktif dan kembali seperti semula
                saat halaman dimuat ulang.
              </p>
            </details>
            <details name="faq">
              <summary>Bisa daftar akun sendiri?</summary>
              <p>
                Belum. Pendaftaran masih ditutup, jadi untuk sekarang silakan
                lewat demo.
              </p>
            </details>
          </div>
        </section>

        <section className="rail block">
          <span className="tab">Giliran Anda</span>
          <div className="close">
            <div>
              <h2>Dompet boleh satu. Catatannya jangan.</h2>
              <div className="acts">
                <button
                  type="button"
                  className="pill lemon"
                  onClick={handleDemo}
                >
                  Coba demo
                  <i className="tri" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => scrollToSection('mulai')}>
                  Lihat cara pakainya
                </button>
              </div>
            </div>
            <svg viewBox="0 0 560 250" aria-hidden="true">
              <path
                d="M30 40h540v220H30z"
                fill="#fff"
                stroke="#dfe0de"
              />
              <path
                d="M30 92h530M30 144h530M30 196h530"
                stroke="#eceeea"
              />
              <path
                d={GARIS_BISNIS}
                fill="none"
                stroke="#a6d4e7"
                strokeWidth={4}
              />
              <path
                d={GARIS_PRIBADI}
                fill="none"
                stroke="#fc7ec7"
                strokeWidth={4}
              />
              <g fontSize="14" fill="#544145">
                <circle cx="54" cy="64" r="5" fill="#fc7ec7" />
                <text x="66" y="69">
                  Masuk, pribadi
                </text>
                <circle cx="184" cy="64" r="5" fill="#a6d4e7" />
                <text x="196" y="69">
                  Masuk, bisnis
                </text>
              </g>
            </svg>
          </div>
        </section>
      </main>

      <div className="rail">
        <footer>
          <div ref={trayRef} className="tray">
            <svg className="big" viewBox="0 0 26 28" aria-hidden="true">
              <path
                d="M7 0h12v12H7zM0 7h26v8a13 13 0 0 1-26 0z"
                fill="#03af54"
              />
              <path
                d="M0 11.5h26"
                stroke="#f8faf7"
                strokeWidth=".7"
                strokeDasharray="1.4 1.1"
              />
            </svg>
            <div ref={coinsRef} className="coins" aria-hidden="true">
              <svg viewBox="0 0 80 80">
                <circle cx="40" cy="40" r="40" fill="#ff4eaf" />
                <circle cx="40" cy="40" r="22" fill="#4b003a" />
                <path
                  d="M40 26l14 14-14 14-14-14z"
                  fill="#fae261"
                />
              </svg>
              <svg viewBox="0 0 80 80">
                <circle cx="40" cy="40" r="40" fill="#a6d4e7" />
                <rect
                  x="18"
                  y="28"
                  width="44"
                  height="24"
                  rx="12"
                  fill="#fff"
                />
                <path
                  d="M40 28h10a12 12 0 0 1 0 24H40z"
                  fill="#5f44e6"
                />
              </svg>
              <svg viewBox="0 0 80 80">
                <circle cx="40" cy="40" r="40" fill="#fae261" />
                <path d="M32 20h16v14H32z" fill="#ff4eaf" />
                <path
                  d="M22 30h36v12a18 18 0 0 1-36 0z"
                  fill="#2a0f14"
                />
              </svg>
              <svg viewBox="0 0 80 80">
                <circle cx="40" cy="40" r="40" fill="#03af54" />
                <path
                  d="M40 16l24 24-24 24-24-24z"
                  fill="#06580f"
                />
                <circle cx="40" cy="40" r="10" fill="#70d692" />
              </svg>
              <svg viewBox="0 0 80 80">
                <circle cx="40" cy="40" r="40" fill="#ffab8d" />
                <circle cx="31" cy="40" r="15" fill="#2a0f14" />
                <circle
                  cx="49"
                  cy="40"
                  r="15"
                  fill="#fff"
                  fillOpacity=".85"
                />
              </svg>
              <svg viewBox="0 0 80 80">
                <circle cx="40" cy="40" r="40" fill="#5f44e6" />
                <path
                  d="M40 18l20 11-20 11-20-11z"
                  fill="#fae261"
                />
                <path
                  d="M20 29l20 11v23L20 52z"
                  fill="#fc7ec7"
                />
                <path
                  d="M60 29L40 40v23l20-11z"
                  fill="#a6d4e7"
                />
              </svg>
              <svg viewBox="0 0 80 80">
                <circle cx="40" cy="40" r="40" fill="#fc7ec7" />
                <path
                  d="M22 46h9v14h-9zM35 34h9v26h-9zM48 22h9v38h-9z"
                  fill="#4b003a"
                />
              </svg>
            </div>
          </div>
          <div>
            <div className="maker">
              <h3>Dibuat oleh Tyo Putra</h3>
              <p>
                Aplikasi ini saya pakai sendiri setiap hari. Punya saran,
                pertanyaan, atau lowongan? Kabari saya.
              </p>
              <a
                className="pill violet"
                href="https://www.linkedin.com/in/tyo-pratama/"
                target="_blank"
                rel="noopener noreferrer"
              >
                Kirim pesan
              </a>
            </div>
            <div className="dir">
              <div>
                <b>Pribadi</b>
                <button
                  type="button"
                  onClick={() => scrollToSection('pribadi')}
                >
                  Kategori pengeluaran
                </button>
              </div>
              <div>
                <b>Bisnis</b>
                <button type="button" onClick={() => scrollToSection('bisnis')}>
                  Nota dan stok
                </button>
              </div>
              <div>
                <b>Pengadaan</b>
                <button
                  type="button"
                  onClick={() => scrollToSection('pengadaan')}
                >
                  Enam tahap belanja
                </button>
              </div>
              <div>
                <b>Aplikasi</b>
                <button type="button" onClick={handleDemo}>
                  Coba demo
                </button>
                <button type="button" onClick={() => scrollToSection('tanya')}>
                  Tanya jawab
                </button>
              </div>
            </div>
          </div>
        </footer>
        <p className="legal">
          Semua nama, perusahaan, dan angka contoh di halaman ini fiktif.
        </p>
      </div>
    </div>
  )
}
