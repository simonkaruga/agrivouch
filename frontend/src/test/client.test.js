import { describe, it, expect, vi, beforeEach } from 'vitest'
import axios from 'axios'
import api from '../api/client'

describe('api client session refresh', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('token', 'old')
    localStorage.setItem('refreshToken', 'r1')
  })

  it('refreshes once for concurrent 401s and retries both requests', async () => {
    const seen = []
    api.defaults.adapter = async (config) => {
      seen.push(config.headers.Authorization)
      if (config.headers.Authorization === 'Bearer old') {
        const err = new Error('401'); err.config = config; err.response = { status: 401, config }
        throw err
      }
      return { data: { ok: config.url }, status: 200, statusText: 'OK', headers: {}, config }
    }
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: 'new', refreshToken: 'r2' } })
    const [a, b] = await Promise.all([api.get('/farmers'), api.get('/lots')])
    expect(a.data.ok).toBe('/farmers')
    expect(b.data.ok).toBe('/lots')
    expect(post).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('token')).toBe('new')
    expect(localStorage.getItem('refreshToken')).toBe('r2')
    expect(seen.filter(h => h === 'Bearer new')).toHaveLength(2)
    post.mockRestore()
  })

  it('clears the session when refresh fails', async () => {
    api.defaults.adapter = async (config) => {
      const err = new Error('401'); err.config = config; err.response = { status: 401, config }
      throw err
    }
    const post = vi.spyOn(axios, 'post').mockRejectedValue(new Error('refresh failed'))
    await expect(api.get('/farmers')).rejects.toBeTruthy()
    expect(localStorage.getItem('token')).toBeNull()
    expect(localStorage.getItem('refreshToken')).toBeNull()
    post.mockRestore()
  })
})
