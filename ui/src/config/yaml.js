/**
 * What the API sends of a rule or a profile, written as YAML. It is not the file: the server sends what it read, so
 * comments are gone and the layout is this one. A text is left plain only when no YAML reader can take it for anything
 * else; all others are in double quotes, where the escapes of JSON are those of YAML.
 */
const PLAIN = /^[A-Za-z_][\w./-]*( [\w./-]+)*$/;
const RESERVED = /^(y|n|yes|no|true|false|on|off|null)$/i;

function scalar(value) {
  if (typeof value !== "string") return value === undefined ? "null" : JSON.stringify(value);
  if (PLAIN.test(value) && !RESERVED.test(value)) return value;
  return JSON.stringify(value).replace(/[\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

const isNested = (value) => value !== null && typeof value === "object" && Object.keys(value).length > 0;
const empty = (value) => (Array.isArray(value) ? "[]" : "{}");
const inline = (value) => (value !== null && typeof value === "object" ? empty(value) : scalar(value));

function lines(value) {
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (!isNested(item)) return [`- ${inline(item)}`];
      const [first, ...rest] = lines(item);
      return [`- ${first}`, ...rest.map((line) => `  ${line}`)];
    });
  }
  return Object.entries(value).flatMap(([key, item]) =>
    isNested(item) ? [`${scalar(key)}:`, ...lines(item).map((line) => `  ${line}`)] : [`${scalar(key)}: ${inline(item)}`],
  );
}

export const toYaml = (value) => `${isNested(value) ? lines(value).join("\n") : inline(value)}\n`;
