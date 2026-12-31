import exchange from 'stackchan-gateway-browser'
import { decodePCM } from 'stackchan-gateway-pcm'
import Timer from 'timer'

let owner
export default function createMicrophone(onFrame, onError, local) {
  let timer
  const stop = () => {
    if (timer) Timer.clear(timer)
    timer = undefined
    if (owner === stop) {
      owner = undefined
      exchange({ action: 'mic-stop' })
    }
  }
  return {
    start() {
      if (timer) return
      if (local && owner) throw new Error('Microphone busy')
      owner?.()
      exchange({ action: 'mic-start', local: !!local })
      owner = stop
      timer = Timer.repeat(() => {
        try {
          for (let i = 0; i < 8; i++) {
            const result = exchange({ action: 'mic' })
            if (!result?.payload) break
            if (local) local(decodePCM(result.payload))
            else onFrame(result.payload)
          }
        } catch (error) {
          stop()
          onError(String(error))
        }
      }, 20)
    },
    stop,
  }
}
