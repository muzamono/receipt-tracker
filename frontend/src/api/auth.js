import client from './client'

const TOKEN_KEY = 'kira_token'

export function getToken() {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token)
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
}

export async function register(email, password) {
  const { data } = await client.post('/auth/register', { email, password })
  setToken(data.token)
  return data.user
}

export async function login(email, password) {
  const { data } = await client.post('/auth/login', { email, password })
  setToken(data.token)
  return data.user
}

export async function me() {
  const { data } = await client.get('/auth/me')
  return data
}
