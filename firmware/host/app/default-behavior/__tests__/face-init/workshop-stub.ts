// No network service in the isolated face screen tests.
export function workshopFor(_robot: unknown) {
  return {
    request(_action: string, _body: unknown): Promise<unknown> {
      return Promise.reject(new Error('Gateway connection failed'))
    },
  }
}
