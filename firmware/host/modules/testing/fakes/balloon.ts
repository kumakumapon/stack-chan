/** Minimal effect for the Node Companion integration tests. */
export class SpeechBalloon {
  text: string
  behavior = {
    setText: (_content: unknown, text: string) => {
      this.text = text
    },
  }

  constructor(options: { text: string }) {
    this.text = options.text
  }
}
