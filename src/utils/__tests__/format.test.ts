import { describe, expect, it } from 'vitest'
import {
  fmtIn,
  fmtNet,
  fmtOut,
  formatDateShortID,
  formatIDR,
  formatNominalDraft,
  niceAxisStep,
  parseNominalInput,
} from '../format'

describe('format utilities (aturan 6.1 & v4)', () => {
  it('memformat Rupiah tanpa spasi sebagai "Rp10.000"', () => {
    expect(formatIDR(10000)).toBe('Rp10.000')
    expect(formatIDR(0)).toBe('Rp0')
    expect(formatIDR(1250499)).toBe('Rp1.250.499')
  })

  it('tidak pernah menampilkan "−Rp0"', () => {
    expect(fmtIn(0)).toBe('Rp0')
    expect(fmtOut(0)).toBe('Rp0')
    expect(fmtNet(0)).toBe('Rp0')
    expect(fmtIn(50000)).toBe('+Rp50.000')
    expect(fmtOut(50000)).toBe('\u2212Rp50.000')
    expect(fmtNet(-25000)).toBe('\u2212Rp25.000')
  })

  it('memvalidasi input nominal: menolak "15rb" dan koma 3 digit ("45,000"), menerima "45.000,50" sebagai 45000', () => {
    expect(parseNominalInput('')).toMatchObject({ valid: false })
    expect(parseNominalInput('15rb')).toMatchObject({ valid: false })
    expect(parseNominalInput('Rp100')).toMatchObject({ valid: false })
    expect(parseNominalInput('45,000')).toMatchObject({
      valid: false,
      error: expect.stringContaining('koma'),
    })
    expect(parseNominalInput('1,250,000')).toMatchObject({ valid: false })
    expect(parseNominalInput('45,000.50')).toMatchObject({ valid: false })
    expect(parseNominalInput('10.000')).toEqual({
      valid: true,
      value: 10000,
      error: null,
    })
    expect(parseNominalInput('45.000,50')).toEqual({
      valid: true,
      value: 45000,
      error: null,
    })
    expect(parseNominalInput('45.000,5')).toEqual({
      valid: true,
      value: 45000,
      error: null,
    })
    expect(parseNominalInput('0', false)).toMatchObject({ valid: false })
    expect(parseNominalInput('0', true)).toEqual({
      valid: true,
      value: 0,
      error: null,
    })
  })

  it('memformat draft ketikan ribuan dan membiarkan huruf/koma agar dapat divalidasi', () => {
    expect(formatNominalDraft('45000')).toBe('45.000')
    expect(formatNominalDraft('45.000,50')).toBe('45.000,50')
    expect(formatNominalDraft('15rb')).toBe('15rb')
  })

  it('memformat tanggal ringkas "11 Des 2026"', () => {
    expect(formatDateShortID('2026-12-11')).toBe('11 Des 2026')
  })

  it('menghitung tick sumbu Y grafik bulat', () => {
    const axis = niceAxisStep(7_350_000, 4)
    expect(axis.ticks[0]).toBe(0)
    expect(axis.top).toBeGreaterThanOrEqual(7_350_000)
    expect(axis.step).toBe(2_000_000)
  })
})
