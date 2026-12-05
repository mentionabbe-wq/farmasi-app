const router = require('express').Router()
const { read, write } = require('../db')
const { bersihkanItems } = require('../barangkeluar')

router.get('/', (req, res) => {
  const { dari, sampai, bulan, tujuan } = req.query
  let data = read('penjualan').sort((a, b) => b.tgl.localeCompare(a.tgl) || b.id - a.id)
  if (bulan)  data = data.filter(d => d.tgl.slice(0, 7) === bulan)
  else {
    if (dari)   data = data.filter(d => d.tgl >= dari)
    if (sampai) data = data.filter(d => d.tgl <= sampai)
  }
  if (tujuan) data = data.filter(d => d.tujuan === tujuan)
  res.json(data)
})

router.post('/', (req, res) => {
  const { tgl, shift = '', tujuan = '', detail = {}, total_resep, total_nominal, ket = '' } = req.body
  if (!tgl) return res.status(400).json({ error: 'tgl wajib diisi' })
  const totalResep   = total_resep   !== undefined ? +total_resep   : Object.values(detail).reduce((s, k) => s + (+k.resep   || 0), 0)
  const totalNominal = total_nominal !== undefined ? +total_nominal : Object.values(detail).reduce((s, k) => s + (+k.nominal || 0), 0)
  // obat yang keluar pada pelayanan ini (per item), harga bawaan dari penerimaan terakhir
  const items = Array.isArray(req.body.items) ? bersihkanItems(req.body.items).map(({ dikenal, ...it }) => it) : []
  if (!totalResep && !totalNominal && !items.length) return res.status(400).json({ error: 'isi jumlah resep/nominal atau obat yang keluar' })
  const item = { id: Date.now(), dibuat_oleh: (req.authUser && req.authUser.nama) || '', tgl, shift, tujuan, detail, total_resep: totalResep, total_nominal: totalNominal, ket, ...(items.length ? { items } : {}), created_at: new Date().toISOString() }
  const data = read('penjualan')
  data.push(item)
  write('penjualan', data)
  res.status(201).json(item)
})

router.delete('/:id', (req, res) => {
  write('penjualan', read('penjualan').filter(d => String(d.id) !== req.params.id))
  res.json({ ok: true })
})

const { sendSheet } = require('../xlsxutil')
router.get('/excel', (req, res) => {
  const tujuanMap = Object.fromEntries(read('tujuan').map(t => [t.id, t.label]))
  const kats = read('kategori_pj').sort((a, b) => (a.urutan || 0) - (b.urutan || 0))
  const { dari, sampai } = req.query
  const data = read('penjualan').filter(d => (!dari || d.tgl >= dari) && (!sampai || d.tgl <= sampai)).sort((a, b) => b.tgl.localeCompare(a.tgl) || b.id - a.id)
  const header = ['Tanggal', 'Shift', 'Farmasi', 'Total Resep', 'Total Nominal', ...kats.flatMap(k => [k.label + ' Resep', k.label + ' Nominal']), 'Jumlah Item Obat', 'Dibuat Oleh']
  const rows = data.map(d => [
    d.tgl, d.shift || '', tujuanMap[d.tujuan] || d.tujuan || '', d.total_resep || 0, d.total_nominal || 0,
    ...kats.flatMap(k => [(d.detail || {})[k.id]?.resep || 0, (d.detail || {})[k.id]?.nominal || 0]),
    (d.items || []).length, d.dibuat_oleh || ''
  ])
  const cols = [{ wch: 12 }, { wch: 10 }, { wch: 18 }, { wch: 12 }, { wch: 16 }, ...kats.flatMap(() => [{ wch: 12 }, { wch: 16 }]), { wch: 12 }, { wch: 16 }]
  const rinci = data.flatMap(d => (d.items || []).map(it => [d.tgl, d.shift || '', tujuanMap[d.tujuan] || d.tujuan || '', it.barang, it.jumlah, it.satuan || '', it.harga || 0, Math.round(it.jumlah * (it.harga || 0))]))
  sendSheet(res, 'Pelayanan.xlsx', [
    { name: 'Penjualan', header, rows, cols },
    { name: 'Obat Keluar', header: ['Tanggal', 'Shift', 'Farmasi', 'Nama Barang', 'Jumlah', 'Satuan', 'Harga', 'Nilai'], rows: rinci, cols: [{ wch: 12 }, { wch: 10 }, { wch: 20 }, { wch: 44 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 16 }] },
  ])
})

module.exports = router
