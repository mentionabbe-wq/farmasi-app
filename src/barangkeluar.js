// Rincian obat keluar per item (dipakai Mutasi & Serah Terima) + harga dari penerimaan terakhir
const { read } = require('./db')

const kunci = s => String(s || '').trim().replace(/\s+/g, ' ').toUpperCase()

// nama barang yang pernah diterima (+ master barang) dengan harga terima terakhir (setelah diskon)
function daftarBarang() {
  const peta = new Map()
  const pen = read('penerimaan').slice().sort((a, b) => String(a.tgl).localeCompare(String(b.tgl)))
  for (const r of pen) for (const it of r.items || []) {
    if (!it.barang || !(+it.jumlah_terima > 0)) continue
    const harga = Math.round((+it.harga_terima || 0) * (1 - (+it.diskon || 0) / 100) * 100) / 100
    peta.set(kunci(it.barang), { nama: String(it.barang).trim(), harga, tgl: r.tgl })
  }
  for (const b of read('barang')) if (b.nama && !peta.has(kunci(b.nama))) peta.set(kunci(b.nama), { nama: String(b.nama).trim(), harga: 0, tgl: '' })
  return peta
}

function bersihkanItems(items, peta) {
  if (!Array.isArray(items)) return []
  peta = peta || daftarBarang()
  return items.slice(0, 1000).map(it => {
    const barang = String(it.barang || '').trim().slice(0, 200)
    const dikenal = peta.get(kunci(barang))
    const jumlah = Math.max(0, +it.jumlah || 0)
    let harga = +it.harga
    if (!(harga >= 0) || it.harga === '' || it.harga == null) harga = dikenal ? dikenal.harga : 0
    return { barang: dikenal ? dikenal.nama : barang, jumlah, satuan: String(it.satuan || '').trim().slice(0, 30), harga, dikenal: !!dikenal }
  }).filter(it => it.barang && it.jumlah > 0)
}

const nilaiItems = items => Math.round(items.reduce((s, it) => s + it.jumlah * (it.harga || 0), 0))

module.exports = { daftarBarang, bersihkanItems, nilaiItems, kunci }
