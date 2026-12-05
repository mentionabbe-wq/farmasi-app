const router = require('express').Router()
const multer = require('multer')
const XLSX = require('xlsx')
const { read, write } = require('../db')
const { daftarBarang, bersihkanItems, nilaiItems } = require('../barangkeluar')

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } })

router.get('/', (req, res) => {
  const { dari, sampai, tujuan } = req.query
  let data = read('mutasi').sort((a, b) => b.tgl.localeCompare(a.tgl) || b.id - a.id)
  if (dari)   data = data.filter(d => d.tgl >= dari)
  if (sampai) data = data.filter(d => d.tgl <= sampai)
  if (tujuan) data = data.filter(d => d.tujuan === tujuan)
  res.json(data)
})

// daftar nama obat/BMHP dari penerimaan untuk isian otomatis (beserta harga terima terakhir)
router.get('/nama-barang', (req, res) => {
  res.json([...daftarBarang().values()].sort((a, b) => a.nama.localeCompare(b.nama)))
})

// baca daftar obat keluar dari Excel/CSV: kolom Nama Barang, Jumlah, Satuan (opsional), Harga (opsional)
router.post('/import-items', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file wajib diunggah' })
  let rows
  try {
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' })
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: false, defval: '' })
  } catch (e) { return res.status(400).json({ error: 'gagal membaca file: ' + e.message }) }
  const cariKolom = (hdr, pola) => hdr.findIndex(h => pola.test(String(h).trim()))
  const h = rows.findIndex(r => r.some(c => /nama|barang|obat|item/i.test(String(c))) && r.some(c => /jumlah|jml|qty|banyak/i.test(String(c))))
  let iNama = 0, iJml = 1, iSat = 2, iHrg = 3
  if (h >= 0) {
    const hdr = rows[h]
    iNama = cariKolom(hdr, /nama|barang|obat|item/i); iJml = cariKolom(hdr, /jumlah|jml|qty|banyak/i)
    iSat = cariKolom(hdr, /satuan|unit/i); iHrg = cariKolom(hdr, /harga/i)
  }
  const mentah = rows.slice(h + 1).map(r => ({ barang: r[iNama], jumlah: r[iJml], satuan: iSat >= 0 ? r[iSat] : '', harga: iHrg >= 0 && r[iHrg] !== '' ? r[iHrg] : undefined }))
  const items = bersihkanItems(mentah)
  if (!items.length) return res.status(400).json({ error: 'tidak ada baris obat yang terbaca (perlu kolom Nama Barang dan Jumlah)' })
  res.json({ items, tidakDikenal: items.filter(i => !i.dikenal).length })
})

// rincian obat (opsional); nominal dihitung dari rincian bila tidak diisi
function siapkan(body, cur = {}) {
  const items = Array.isArray(body.items) ? bersihkanItems(body.items).map(({ dikenal, ...it }) => it) : (cur.items || [])
  let jml = body.jml !== undefined && body.jml !== '' && body.jml !== null ? +body.jml : cur.jml
  if (!(jml > 0) && items.length) jml = nilaiItems(items)
  return { items, jml }
}

router.post('/', (req, res) => {
  const { tgl, no = '', tujuan, petugas = '', ket = '' } = req.body
  const { items, jml } = siapkan(req.body)
  if (!(jml > 0) || !tujuan) return res.status(400).json({ error: 'tujuan dan nominal (atau rincian obat) wajib diisi' })
  const item = {
    id: Date.now(), dibuat_oleh: (req.authUser && req.authUser.nama) || '',
    tgl: tgl || new Date().toISOString().slice(0, 10),
    no, tujuan,
    jml,
    petugas, ket,
    ...(items.length ? { items } : {}),
    created_at: new Date().toISOString()
  }
  const data = read('mutasi')
  data.push(item)
  write('mutasi', data)
  res.status(201).json(item)
})

router.delete('/:id', (req, res) => {
  write('mutasi', read('mutasi').filter(d => String(d.id) !== req.params.id))
  res.json({ ok: true })
})

router.put('/:id', (req, res) => {
  const data = read('mutasi')
  const i = data.findIndex(d => String(d.id) === req.params.id)
  if (i < 0) return res.status(404).json({ error: 'data tidak ditemukan' })
  const cur = data[i]
  const { tgl, no, tujuan, petugas, ket } = req.body
  const { items, jml } = siapkan(req.body, cur)
  data[i] = { ...cur, tgl: tgl ?? cur.tgl, no: no ?? cur.no, tujuan: tujuan ?? cur.tujuan, jml, petugas: petugas ?? cur.petugas, ket: ket ?? cur.ket, items }
  if (!items.length) delete data[i].items
  write('mutasi', data)
  res.json(data[i])
})

const { sendSheet } = require('../xlsxutil')
router.get('/excel', (req, res) => {
  const tujuanMap = Object.fromEntries(read('tujuan').map(t => [t.id, t.label]))
  const { dari, sampai } = req.query
  const data = read('mutasi').filter(d => (!dari || d.tgl >= dari) && (!sampai || d.tgl <= sampai)).sort((a, b) => b.tgl.localeCompare(a.tgl) || b.id - a.id)
  const rows = data.map(d => [d.tgl, d.no || '', tujuanMap[d.tujuan] || d.tujuan || '', d.jml || 0, (d.items || []).length, d.petugas || '', d.ket || '', d.dibuat_oleh || ''])
  const rinci = data.flatMap(d => (d.items || []).map(it => [d.tgl, d.no || '', tujuanMap[d.tujuan] || d.tujuan || '', it.barang, it.jumlah, it.satuan || '', it.harga || 0, Math.round(it.jumlah * (it.harga || 0))]))
  sendSheet(res, 'Mutasi.xlsx', [
    { name: 'Mutasi', header: ['Tanggal', 'No', 'Tujuan', 'Jumlah Nominal', 'Jumlah Item', 'Petugas', 'Keterangan', 'Dibuat Oleh'], rows, cols: [{ wch: 12 }, { wch: 14 }, { wch: 22 }, { wch: 18 }, { wch: 11 }, { wch: 18 }, { wch: 30 }, { wch: 16 }] },
    { name: 'Rincian Obat Keluar', header: ['Tanggal', 'No', 'Tujuan', 'Nama Barang', 'Jumlah', 'Satuan', 'Harga', 'Nilai'], rows: rinci, cols: [{ wch: 12 }, { wch: 14 }, { wch: 22 }, { wch: 44 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 16 }] },
  ])
})

module.exports = router
