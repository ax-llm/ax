// ax-example:start
// title: Can the headphones arrive before Friday?
// group: short-agents
// description: Watch an agent look up an order, check stock and compare delivery dates. Pass --both or --empty to change the sample store.
// provider: openai
// env: OPENAI_API_KEY
// level: beginner
// order: 12
// ax-example:end
import { AxAIOpenAIModel, agent, ai, f, fn } from '@ax-llm/ax';

const llm = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_API_KEY!,
  config: { model: AxAIOpenAIModel.GPT6Luna },
});
if (process.argv.includes('--both') && process.argv.includes('--empty')) {
  throw new Error('Choose either --both or --empty.');
}
const inventory = [
  {
    warehouse: 'West',
    origin: 'W31',
    pairs: process.argv.includes('--both') ? 2 : 0,
  },
  {
    warehouse: 'East',
    origin: 'E54',
    pairs: process.argv.includes('--empty') ? 0 : 3,
  },
];

// These are the only operations the agent can perform in the store.
const findOrder = fn('findOrder')
  .description('Find the item and product code for the customer’s order.')
  .arg('orderId', f.number())
  .returnsField('product', f.string())
  .returnsField('sku', f.string())
  .handler(({ orderId }) => {
    if (orderId !== 481) throw new Error('Unknown order.');
    console.log('Found blue headphones for order #481.');
    return { product: 'Blue headphones', sku: 'HP-718' };
  })
  .build();

const stock = fn('stock')
  .description(
    'Use the SKU from findOrder. Returns the stock count and shipping origin for each warehouse.'
  )
  .arg('sku', f.string())
  .returnsField(
    'locations',
    f
      .object({
        warehouse: f.string(),
        origin: f.string(),
        pairs: f.number(),
      })
      .array()
  )
  .handler(({ sku }) => {
    if (sku !== 'HP-718') throw new Error('Unknown product code.');
    console.table(inventory);
    return { locations: inventory };
  })
  .build();

const delivery = fn('delivery')
  .description(
    'Find the fastest shipping option from one origin code. Check each in-stock origin once to compare delivery dates.'
  )
  .arg('origin', f.string())
  .returnsField('warehouse', f.string())
  .returnsField('arrival', f.string())
  .returnsField('service', f.string())
  .handler(({ origin }) => {
    const site = inventory.find((row) => row.origin === origin);
    if (!site?.pairs) throw new Error('Check stock for an available origin.');
    const { warehouse } = site;
    const arrival = warehouse === 'West' ? 'Wednesday' : 'Thursday';
    console.log(warehouse, 'can deliver on', arrival);
    return { warehouse, arrival, service: 'express' };
  })
  .build();

const helper = agent(
  'orderId:number, question:string -> reply:string "In plain English, offer the earliest delivery day and ask for confirmation, or explain if sold out. Omit internal codes."',
  { functions: [findOrder, stock, delivery] }
);

helper.addActorInstruction(
  'Check stock for the ordered item. Compare delivery dates from every warehouse with stock before replying.'
);

const { reply } = await helper.forward(llm, {
  orderId: 481,
  question: 'I fly on Friday. Can a replacement arrive before then?',
});

console.log(reply);
