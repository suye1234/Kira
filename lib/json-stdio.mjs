export async function readJsonStdin(input = process.stdin) {
  const chunks = [];
  for await (const chunk of input) {
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function writeJsonStdout(value, output = process.stdout) {
  output.write(`${JSON.stringify(value)}\n`);
}
