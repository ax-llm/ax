// Exercise the same Mermaid files that readers see and download. Only the
// model responses are scripted. AxFlow does the wiring and branch selection.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AxMockAIService, flow } from '../src/ax/index.js';

function diagram(name) {
  const url = new URL(
    `../website/static/workflows/${name}.mmd`,
    import.meta.url
  );
  return flow(readFileSync(url, 'utf8'));
}

function scriptedAI(answer) {
  return new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async (request) => ({
      results: [
        {
          index: 0,
          content: answer(request.chatPrompt.at(-1).content),
          finishReason: 'stop',
        },
      ],
    }),
  });
}

const reply = 'Lo siento. Podemos enviarte un par nuevo.';
const greeting = await diagram('reply').forward(
  scriptedAI((prompt) => {
    if (prompt.includes('Message:'))
      return 'Language: Spanish\nProblem: Broken headphones';
    assert.match(prompt, /Language: Spanish/);
    assert.match(prompt, /Problem: Broken headphones/);
    assert.match(prompt, /Decision: Offer a replacement/);
    return `Reply: ${reply}`;
  }),
  {
    message: 'Mis auriculares llegaron rotos.',
    decision: 'Offer a replacement.',
  }
);
assert.deepEqual(greeting, { reply });

const message = 'Can I get a replacement pair of headphones by Friday?';
const cases = [
  {
    id: 'available',
    label: 'On time',
    inventory: '3 pairs in stock',
    estimate: 'Thursday',
    ready: 'yes',
    text: 'We can get a replacement pair to you by Thursday. Would that work?',
  },
  {
    id: 'late',
    label: 'Too late',
    inventory: '3 pairs in stock',
    estimate: 'Next Monday',
    ready: 'no',
    text: 'Delivery would miss Friday. Check whether the customer can pick up a pair nearby.',
  },
  {
    id: 'sold-out',
    label: 'Sold out',
    inventory: 'No pairs left',
    estimate: 'Thursday if available',
    ready: 'no',
    text: 'The warehouse is out of stock. Check other stores before promising Friday delivery.',
  },
];
const delivery = diagram('delivery');
assert.equal(delivery.getExecutionPlan().maxParallelism, 2);
for (const sample of cases) {
  const { inventory, estimate, ready, text } = sample;
  const timing = `${estimate} (requested by Friday)`;
  const ai = scriptedAI((prompt) => {
    if (prompt.includes('Message:'))
      return 'Product: Headphones\nDeadline: Friday';
    if (prompt.includes('Inventory:')) {
      assert.match(prompt, /Product: Headphones/);
      return `Availability: ${inventory}`;
    }
    if (prompt.includes('Estimate:')) {
      assert.match(prompt, /Deadline: Friday/);
      return `Timing: ${timing}`;
    }
    assert.ok(prompt.includes(`Timing: ${timing}`));
    if (prompt.includes('Product:')) {
      return prompt.includes('Availability:')
        ? `Note: ${text}`
        : `Reply: ${text}`;
    }
    assert.ok(prompt.includes(`Availability: ${inventory}`));
    return `Ready: ${ready}`;
  });
  let events;
  const out = await delivery.forward(
    ai,
    { message, inventory, estimate },
    {
      onRun: (report) => {
        events = report.events;
      },
    }
  );
  const offer = ready === 'yes';
  assert.deepEqual(out, offer ? { reply: text } : { note: text });
  const skipped = events
    .filter((e) => e.status === 'skipped')
    .map((e) => e.path);
  assert.deepEqual(skipped, [offer ? 'root/review' : 'root/offer']);
}
console.log(JSON.stringify({ message, cases, reply: greeting.reply }));
