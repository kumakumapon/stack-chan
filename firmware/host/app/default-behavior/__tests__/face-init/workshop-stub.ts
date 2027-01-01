// No network service in the isolated face screen tests.
export const service = {
  request(_action: string, _body: unknown): Promise<unknown> {
    return Promise.reject(new Error('Gateway connection failed'))
  },
}

export function workshopFor(_robot: unknown) {
  return service
}
