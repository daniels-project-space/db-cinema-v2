const BODYLESS_METHODS = new Set(["GET", "HEAD"]);

export function methodCarriesBody(method: string) {
  return !BODYLESS_METHODS.has(method.toUpperCase());
}

export function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Preserve repeated Set-Cookie values. Other headers follow the Fetch combination rules. */
export function headerPairs(headers: Headers): [string, string][] {
  const pairs: [string, string][] = [];
  const cookies = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : null;
  headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    pairs.push([key, value]);
  });
  if (cookies?.length) {
    for (const cookie of cookies) pairs.push(["set-cookie", cookie]);
  } else {
    headers.forEach((value, key) => {
      if (key.toLowerCase() === "set-cookie") pairs.push([key, value]);
    });
  }
  return pairs;
}

export function headersFromPairs(pairs: ReadonlyArray<readonly string[]>) {
  const headers = new Headers();
  for (const pair of pairs) {
    if (pair.length !== 2) continue;
    headers.append(pair[0]!, pair[1]!);
  }
  return headers;
}

export function responseBody(status: number, bytes: Uint8Array) {
  return status === 101 || status === 204 || status === 205 || status === 304 ? null : bytes;
}
