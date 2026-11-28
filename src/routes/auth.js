const router = require('express').Router()
const crypto = require('crypto')
const { read, write } = require('../db')

const hashPw = (password, salt) => crypto.scryptSync(String(password), salt, 64).toString('hex')
const newToken = () => crypto.randomBytes(24).toString('hex')

// Masa berlaku sesi login (hari). Sesi yang lewat dihapus saat ada login baru.
const SESSION_MS = (+process.env.SESSION_HARI || 14) * 864e5
const sesiMasihBerlaku = s => Date.now() - (s.created || 0) < SESSION_MS

// Admin: username di ADMIN_USERS (pisahkan dengan koma). Jika tidak diatur, admin = akun yang paling awal dibuat.
function adminList(users = read('users')) {
  const env = String(process.env.ADMIN_USERS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (env.length) return env
  const pertama = [...users].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))[0]
  return pertama ? [pertama.username.toLowerCase()] : []
}
const isAdmin = username => !!username && adminList().includes(String(username).toLowerCase())

function issueToken(username) {
  const token = newToken()
  const sessions = read('sessions').filter(sesiMasihBerlaku)
  sessions.push({ token, username, created: Date.now() })
  write('sessions', sessions)
  return token
}

const publicUser = u => ({ username: u.username, nama: u.nama, admin: isAdmin(u.username) })

// Status untuk halaman login: tampilkan form pendaftaran hanya saat belum ada akun sama sekali
router.get('/status', (req, res) => res.json({ perluSetup: read('users').length === 0 }))

// Pendaftaran: terbuka hanya untuk akun pertama; setelah itu hanya admin yang bisa membuatkan akun
router.post('/register', (req, res) => {
  const { username, nama, password } = req.body
  const users = read('users')
  const pertama = users.length === 0
  if (!pertama && !(req.authUser && isAdmin(req.authUser.username)))
    return res.status(403).json({ error: 'Pendaftaran ditutup. Minta admin farmasi membuatkan akun.' })
  if (!username || !password) return res.status(400).json({ error: 'username & password wajib diisi' })
  if (String(password).length < 6) return res.status(400).json({ error: 'password minimal 6 karakter' })
  if (users.find(u => u.username.toLowerCase() === username.toLowerCase())) return res.status(400).json({ error: 'Username sudah dipakai' })
  const salt = crypto.randomBytes(16).toString('hex')
  const user = { id: `usr_${Date.now()}`, username, nama: nama || username, salt, hash: hashPw(password, salt), created_at: new Date().toISOString(), dibuat_oleh: req.authUser?.username || '' }
  users.push(user)
  write('users', users)
  if (pertama) return res.status(201).json({ token: issueToken(user.username), user: publicUser(user) })
  res.status(201).json({ user: publicUser(user) }) // admin membuatkan akun: admin tetap login dengan akunnya sendiri
})

router.post('/login', (req, res) => {
  const { username, password } = req.body
  const u = read('users').find(x => x.username.toLowerCase() === String(username || '').toLowerCase())
  if (!u || hashPw(password || '', u.salt) !== u.hash) return res.status(401).json({ error: 'Username atau password salah' })
  const token = issueToken(u.username)
  res.json({ token, user: publicUser(u) })
})

router.post('/logout', (req, res) => {
  const token = (req.headers.authorization || '').replace('Bearer ', '').trim()
  write('sessions', read('sessions').filter(s => s.token !== token))
  res.json({ ok: true })
})

router.get('/me', (req, res) => {
  if (!req.authUser) return res.status(401).json({ error: 'belum login' })
  res.json({ user: { ...req.authUser, admin: isAdmin(req.authUser.username) } })
})

router.post('/account', (req, res) => {
  if (!req.authUser) return res.status(401).json({ error: 'belum login' })
  const { nama, password } = req.body
  if (password && String(password).length < 6) return res.status(400).json({ error: 'password minimal 6 karakter' })
  const users = read('users')
  const i = users.findIndex(u => u.username === req.authUser.username)
  if (i < 0) return res.status(404).json({ error: 'user tidak ditemukan' })
  if (nama) users[i].nama = nama
  if (password) { const salt = crypto.randomBytes(16).toString('hex'); users[i].salt = salt; users[i].hash = hashPw(password, salt) }
  write('users', users)
  res.json({ user: publicUser(users[i]) })
})

// ── Kelola akun (khusus admin) ──
function hanyaAdmin(req, res, next) {
  if (!req.authUser) return res.status(401).json({ error: 'belum login' })
  if (!isAdmin(req.authUser.username)) return res.status(403).json({ error: 'Hanya admin yang dapat mengelola akun' })
  next()
}

router.get('/users', hanyaAdmin, (req, res) => {
  const sesi = read('sessions').filter(sesiMasihBerlaku)
  res.json(read('users').map(u => ({ ...publicUser(u), created_at: u.created_at, dibuat_oleh: u.dibuat_oleh || '',
    sesi_aktif: sesi.filter(s => s.username === u.username).length })))
})

router.post('/users/:username/password', hanyaAdmin, (req, res) => {
  const { password } = req.body
  if (!password || String(password).length < 6) return res.status(400).json({ error: 'password minimal 6 karakter' })
  const users = read('users')
  const i = users.findIndex(u => u.username === req.params.username)
  if (i < 0) return res.status(404).json({ error: 'user tidak ditemukan' })
  const salt = crypto.randomBytes(16).toString('hex'); users[i].salt = salt; users[i].hash = hashPw(password, salt)
  write('users', users)
  write('sessions', read('sessions').filter(s => s.username !== users[i].username)) // paksa login ulang
  res.json({ ok: true })
})

router.delete('/users/:username', hanyaAdmin, (req, res) => {
  if (req.params.username === req.authUser.username) return res.status(400).json({ error: 'Tidak bisa menghapus akun sendiri' })
  const users = read('users')
  if (!users.some(u => u.username === req.params.username)) return res.status(404).json({ error: 'user tidak ditemukan' })
  write('users', users.filter(u => u.username !== req.params.username))
  write('sessions', read('sessions').filter(s => s.username !== req.params.username))
  res.json({ ok: true })
})

module.exports = router
module.exports.sesiMasihBerlaku = sesiMasihBerlaku
