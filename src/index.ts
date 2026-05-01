import * as readline from "readline";
import { runCoordinator } from "./coordinator/coordinator";

async function main(): Promise<void> {
  const taskArg = process.argv.slice(2).join(" ").trim();

  if (taskArg) {
    await runCoordinator(taskArg);
    return;
  }

  // Interactive mode
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  console.log("Exploratory Research Engine");
  console.log("Enter a research task (or 'quit' to exit):\n");

  const askForTask = (): void => {
    rl.question("> ", async (input) => {
      const task = input.trim();

      if (!task || task.toLowerCase() === "quit" || task.toLowerCase() === "exit") {
        rl.close();
        return;
      }

      try {
        await runCoordinator(task);
      } catch (err) {
        console.error("Error:", err);
      }

      console.log("\n---\n");
      askForTask();
    });
  };

  askForTask();
}

main().catch(console.error);
