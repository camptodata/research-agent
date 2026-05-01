// Hardcoded example tasks for testing the pipeline
import { runCoordinator } from "../src/coordinator/coordinator";

const EXAMPLES = [
  "Research the top 10 open-source vector databases comparing licensing, performance benchmarks, and ecosystem maturity",
  "Find recent academic literature on multi-agent reinforcement learning with budget constraints — summarize key papers and authors",
  "Profile 5 active projects working on local-first software, including founding team, funding status, and community traction",
];

async function main(): Promise<void> {
  const exampleIndex = parseInt(process.argv[2] || "0", 10);
  const task = EXAMPLES[exampleIndex];

  if (!task) {
    console.log("Available examples:");
    EXAMPLES.forEach((e, i) => console.log(`  ${i}: ${e}`));
    console.log(`\nUsage: npx ts-node scripts/run_example.ts [0-${EXAMPLES.length - 1}]`);
    return;
  }

  console.log(`Running example ${exampleIndex}: "${task}"\n`);
  await runCoordinator(task);
}

main().catch(console.error);
