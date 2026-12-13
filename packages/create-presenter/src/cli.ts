import * as readline from "readline";

/** Asks a question, and throws an error if it's cancelled or there's no terminal to answer from. */
export async function input(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    rl.on("close", () => reject(new Error("Cancelled.")));
    rl.question(prompt, (response) => {
      resolve(response);
      rl.close();
    });
  });
}
