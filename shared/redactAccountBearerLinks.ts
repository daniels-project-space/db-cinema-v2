const PRIVATE_LINK = "[private account link removed]";
const ENTITIES: Record<string, string> = { amp: "&", sol: "/", colon: ":", num: "#", quest: "?" };
const SOFT_BREAK = String.raw`(?:\r?\n[ \t>]{0,8})?`;
const privatePath = ["/account/access", "/account/verification-claim", "/account/setup"]
  .map(path => [...path].map(character => character === "-" ? "\\-" : character).join(SOFT_BREAK)).join("|");
const privatePrefix = String.raw`(?:https?:\/\/[^\s<>"']{1,2048})?(?:${privatePath})(?=[/?#\s]|$)`;
const wrappedBearer = new RegExp(String.raw`${privatePrefix}[^\s<>"'#]{0,2048}(?:#|[?&](?:token|secret|challenge)=)${SOFT_BREAK}(?:[A-Za-z0-9_-]${SOFT_BREAK}){42}[A-Za-z0-9_-]`, "gi");
const shortWrappedBearer = new RegExp(String.raw`${privatePrefix}[^\s<>"'#]{0,2048}(?:#|[?&](?:token|secret|challenge)=)(?:\r?\n[ \t>]{0,8}[A-Za-z0-9_-]{8,128}|[A-Za-z0-9_-]{8,42}\r?\n[ \t>]{0,8}[A-Za-z0-9_-]{4,42})`, "gi");
const wrappedPrivatePath = new RegExp(String.raw`${privatePrefix}(?:[/?#][^\s<>"']*)?`, "gi");

function decodedToken(value: string) {
  let decoded = value;
  for (let pass = 0; pass < 4; pass++) {
    const next = decoded
      .replace(/&#(x[0-9a-f]+|\d+);?/gi, (match, code: string) => {
        const point = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : parseInt(code, 10);
        return Number.isInteger(point) && point >= 0 && point <= 127 ? String.fromCharCode(point) : match;
      })
      .replace(/&(amp|sol|colon|num|quest);/gi, (_, name: string) => ENTITIES[name.toLowerCase()])
      .replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

export function redactAccountBearerLinks(value: string) {
  const joined = value.replace(wrappedBearer, PRIVATE_LINK).replace(shortWrappedBearer, PRIVATE_LINK).replace(wrappedPrivatePath, PRIVATE_LINK);
  return joined.replace(/[^\s<>"']+/g, token => {
    if (token.length > 8192) return PRIVATE_LINK;
    const decoded = decodedToken(token);
    if (/\/account\/(?:access|verification-claim|setup)(?:[/?#]|$)/i.test(decoded.replace(/[\x00-\x20\x7f]/g, ""))) return PRIVATE_LINK;
    if (/%[0-9a-f]{2}|&(?:amp|sol|colon|num|quest);|&#(?:x[0-9a-f]+|\d+);?/i.test(decoded)) return PRIVATE_LINK;
    return token;
  });
}
