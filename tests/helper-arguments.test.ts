import { describe, expect, it } from "vitest";
import { readArguments, readLine } from "@/local/helper/arguments";

const CODE = "ABCD-EFGH-JKMN-PQRS", site = "https://usequery.example.com";
const plain = { code: CODE, site, writes: false, network: false };

describe("what the helper is started with", () => {
  it("reads a line in every way that people paste it", () => {
    for (const line of [`${CODE} --site ${site}`, `  ${CODE.toLowerCase()}   --site ${site}/connections?new=1 \r`, `--site ${site} ${CODE}`, `npx -y ${site}/vendor/local/usequery-connect-0.1.0-ab12cd34.tgz ${CODE} --site ${site}`, `sh ~/Downloads/usequery-connect.sh ${CODE} --site ${site}`]) {
      expect(readLine(line), line).toEqual(plain);
    }
    expect(readLine(`${CODE} --site ${site} --allow-writes --network`)).toEqual({ ...plain, writes: true, network: true });
  });

  it("says what is wrong with anything else", () => {
    const refused = (line: string, message: string) => expect(() => readLine(line), line).toThrow(message);
    refused("", "The code is missing");
    refused("ABCD-EFGH", "isn't complete");
    refused(CODE, "--site needs");
    refused(`${CODE} --site usequery`, "--site needs");
    refused(`${CODE} --site file:///etc/passwd`, "http:// or https://");
    refused(`${CODE} --site ${site} --allow-everything`, "--allow-everything");
    refused(`${CODE} --site ${site} ${CODE}`, "I don't know");
  });

  it("only writes or leaves this computer when asked to", () => {
    expect(readArguments([CODE, "--site", site])).toEqual(plain);
  });
});
