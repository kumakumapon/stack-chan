import { afterEach, describe, expect, it, vi } from 'vitest'

import type { EsptoolAdapter } from '@/services/esptool/esptool-adapter'
import { firmwareInstallInternals, installFirmware } from '@/services/firmware-install/firmware-install-service'

const parts = [
  { path: 'cores3/bootloader.bin', offset: 0 },
  { path: 'cores3/partition-table.bin', offset: 32768 },
  { path: 'cores3/xs_esp32.bin', offset: 65536 },
]

function setupInstall(targets = parts, failure?: { path: string; status: number }) {
  const board = { id: 'cores3', label: 'M5StackChan CoreS3', manifestUrl: 'https://example.test/flash/manifest.json' }
  const manifest = {
    name: 'Stack-chan',
    version: '1.2.3',
    builds: [{ chipFamily: 'ESP32-S3', parts: targets }],
  }
  const fetch = vi.fn(async (input: string | URL) => {
    const url = String(input)
    if (url === board.manifestUrl) return Response.json(manifest)
    if (failure && url === new URL(failure.path, board.manifestUrl).href) {
      return new Response(failure.status === 200 ? new Uint8Array(0) : 'Not found', { status: failure.status })
    }
    return new Response(Uint8Array.from([1, 2, 3]))
  })
  vi.stubGlobal('fetch', fetch)

  const write = vi.fn<EsptoolAdapter['write']>(async (files, progress) => {
    files.forEach(({ bytes }, index) => progress(index, bytes.length, bytes.length))
  })
  const resetToRunApp = vi.fn(async () => {})
  const disconnect = vi.fn(async () => {})
  const adapter = { inspect: async () => 'ESP32-S3', write, resetToRunApp, disconnect }
  const onConfirm = vi.fn(async () => true)
  const onProgress = vi.fn()
  const install = () =>
    installFirmware(
      { setSignals: async () => {} },
      board,
      { onLog: () => {}, onStage: () => {}, onProgress, onConfirm },
      async () => adapter
    )
  return { install, fetch, write, resetToRunApp, disconnect, onConfirm, onProgress }
}

describe('firmware install service', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('validates manifests before exposing write targets', () => {
    expect(() => firmwareInstallInternals.validateManifest({ name: 'broken' })).toThrow(
      'manifestに必要なファームウェア情報がありません'
    )
    expect(firmwareInstallInternals.canonicalChipFamily('ESP32-S3 revision 0.2')).toBe('ESP32-S3')
  })

  it('writes all three parts once, reports completion, resets, and disconnects', async () => {
    const { install, write, resetToRunApp, disconnect, onConfirm, onProgress } = setupInstall()
    const result = await install()
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(write).toHaveBeenCalledOnce()
    expect(write.mock.calls[0][0]).toEqual(
      parts.map(({ offset }) => ({ address: offset, bytes: Uint8Array.from([1, 2, 3]) }))
    )
    expect(onProgress).toHaveBeenLastCalledWith(1)
    expect(resetToRunApp).toHaveBeenCalledOnce()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ partCount: 3, bytesWritten: 9 })
  })

  for (const status of [200, 404]) {
    it.each(parts)(
      `rejects ${status === 200 ? 'empty' : 'missing'} $path before writing any part`,
      async ({ path }) => {
        const { install, write, disconnect, onProgress } = setupInstall(parts, { path, status })
        await expect(install()).rejects.toMatchObject({
          code: 'firmware-fetch',
          message: expect.stringContaining(path),
        })
        expect(write).not.toHaveBeenCalled()
        expect(onProgress).not.toHaveBeenCalledWith(1)
        expect(disconnect).toHaveBeenCalledOnce()
      }
    )
  }

  it('rejects an empty part list before confirmation or writing', async () => {
    const { install, write, disconnect, onConfirm, onProgress } = setupInstall([])
    await expect(install()).rejects.toMatchObject({ code: 'manifest-invalid' })
    expect(onConfirm).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(onProgress).not.toHaveBeenCalledWith(1)
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('resets and disconnects after cancellation without fetching firmware or writing', async () => {
    const { install, fetch, write, resetToRunApp, disconnect, onConfirm } = setupInstall()
    onConfirm.mockResolvedValue(false)
    await expect(install()).resolves.toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
    expect(write).not.toHaveBeenCalled()
    expect(resetToRunApp).toHaveBeenCalledOnce()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})
