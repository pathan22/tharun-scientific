import crypto from 'crypto';
import {
  type FunctionDeclaration,
  type GenerateContentResponse,
  Type,
} from '@google/genai';
import { getDataStore } from './dataStore.ts';
import {
  generateContentWithFallback,
  getServerGeminiClient,
  normalizeChatHistory,
} from './aiUtils.ts';
import {
  getInventoryByProductOrSku,
  getInventorySummary,
  listInventoryWithProducts,
  listStockMovements,
  type InventoryOperation,
} from './inventory.ts';
import type {
  AiStockProposal,
  InventoryItem,
  StockMovement,
} from '../src/types/store.ts';

const queryInventoryTool: FunctionDeclaration = {
  name: 'query_inventory',
  description:
    'Search and inspect live Tharun Scientific inventory quantities, SKU, low-stock items, or reserved stock counts.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: { type: Type.STRING, description: 'Product name, SKU, brand, or "all" for catalogue summary.' },
      brand: { type: Type.STRING, description: 'Optional brand filter.' },
      category: { type: Type.STRING, description: 'Optional category filter.' },
      status: {
        type: Type.STRING,
        description: 'Optional stock status filter: in_stock, low_stock, out_of_stock, unconfirmed, or all.',
      },
      limit: { type: Type.NUMBER, description: 'Maximum items to return (default 20).' },
    },
  },
};

const getRecentMovementsTool: FunctionDeclaration = {
  name: 'get_recent_stock_movements',
  description:
    'Inspect recent inventory stock movements, offline sales deductions, returns, or spreadsheet import history.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      productIdOrSku: { type: Type.STRING, description: 'Optional product ID or SKU to filter movements.' },
      limit: { type: Type.NUMBER, description: 'Max number of movements to return (default 15).' },
    },
  },
};

const proposeStockChangeTool: FunctionDeclaration = {
  name: 'propose_stock_change',
  description:
    'Create a pending stock adjustment proposal for admin confirmation. NEVER directly modifies stock; the admin must click Confirm Stock Update in the UI.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      productIdOrSku: { type: Type.STRING, description: 'Exact SKU or product ID of an existing product.' },
      operation: {
        type: Type.STRING,
        description: 'One of: stock_in (add units), stock_out (remove units), set_quantity (set exact total), set_threshold (update low-stock alert threshold).',
      },
      quantity: { type: Type.NUMBER, description: 'Whole non-negative integer quantity or threshold value.' },
      reason: { type: Type.STRING, description: 'Brief business reason (e.g., "New Borosil shipment received" or "Damaged stock write-off").' },
    },
    required: ['productIdOrSku', 'operation', 'quantity', 'reason'],
  },
};

async function createPendingAiProposal(params: {
  productIdOrSku: string;
  operation: InventoryOperation;
  quantity: number;
  reason: string;
  adminEmail: string;
}): Promise<{ ok: boolean; error?: string; proposal?: AiStockProposal; item?: InventoryItem }> {
  const item = await getInventoryByProductOrSku(params.productIdOrSku);
  if (!item) {
    return {
      ok: false,
      error: `Product "${params.productIdOrSku}" was not found in the catalogue. Proposals can only target existing SKUs.`,
    };
  }

  const qty = Math.floor(Number(params.quantity));
  if (!Number.isFinite(qty) || qty < 0) {
    return { ok: false, error: 'Quantity must be a non-negative whole number.' };
  }
  if ((params.operation === 'stock_in' || params.operation === 'stock_out') && qty <= 0) {
    return { ok: false, error: 'Stock-In and Stock-Out quantities must be greater than 0.' };
  }

  let proposedTotal = item.totalQuantity;
  let proposedThreshold = item.minThreshold;
  if (params.operation === 'stock_in') {
    proposedTotal = item.totalQuantity + qty;
  } else if (params.operation === 'stock_out') {
    if (qty > item.availableQuantity) {
      return {
        ok: false,
        error: `Cannot remove ${qty} units of ${item.productName} (${item.sku}): only ${item.availableQuantity} unit(s) available.`,
      };
    }
    proposedTotal = item.totalQuantity - qty;
  } else if (params.operation === 'set_quantity') {
    if (qty < item.reservedQuantity) {
      return {
        ok: false,
        error: `Cannot set total quantity to ${qty}: ${item.reservedQuantity} unit(s) are reserved.`,
      };
    }
    proposedTotal = qty;
  } else if (params.operation === 'set_threshold') {
    proposedThreshold = qty;
  } else {
    return { ok: false, error: `Unsupported operation: ${params.operation}` };
  }

  const proposedAvailable = Math.max(0, proposedTotal - item.reservedQuantity);
  const now = new Date();
  const expires = new Date(now.getTime() + 15 * 60 * 1000);
  const proposal: AiStockProposal = {
    id: `aiprop-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
    productId: item.productId,
    sku: item.sku,
    productName: item.productName,
    operation: params.operation,
    quantity: qty,
    currentTotal: item.totalQuantity,
    currentAvailable: item.availableQuantity,
    proposedTotal,
    proposedAvailable,
    currentThreshold: item.minThreshold,
    proposedThreshold,
    reason: (params.reason || 'Tharun AI Assistant adjustment').trim().slice(0, 280),
    status: 'pending',
    proposedBy: params.adminEmail,
    createdAt: now.toISOString(),
    expiresAt: expires.toISOString(),
  };

  await getDataStore().insertAiStockProposal(proposal);
  return { ok: true, proposal, item };
}

export async function runAdminAiStockChat(params: {
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string; isError?: boolean }>;
  adminEmail: string;
}): Promise<{
  reply: string;
  pendingProposals: AiStockProposal[];
  referencedInventory: InventoryItem[];
}> {
  const ai = getServerGeminiClient();
  const pendingProposals: AiStockProposal[] = [];
  const referencedMap = new Map<string, InventoryItem>();

  const executeTool = async (name: string, args: Record<string, unknown>) => {
    if (name === 'query_inventory') {
      const q = String(args.query || '').trim().toLowerCase();
      const brand = String(args.brand || '').trim().toLowerCase();
      const category = String(args.category || '').trim().toLowerCase();
      const status = String(args.status || 'all').trim().toLowerCase();
      const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 20)));

      const all = await listInventoryWithProducts();
      const broadQuery =
        !q ||
        ['all', '*', 'products', 'inventory', 'stock', 'catalogue', 'catalog', 'items'].includes(q);

      const matches = all.filter((item) => {
        if (status !== 'all' && item.status !== status) return false;
        if (brand && !item.brand.toLowerCase().includes(brand)) return false;
        if (category && !item.categoryName.toLowerCase().includes(category)) return false;
        if (!broadQuery) {
          const hay =
            `${item.productName} ${item.sku} ${item.brand} ${item.categoryName}`.toLowerCase();
          const terms = q.split(/\s+/).filter(Boolean);
          if (!terms.every((t) => hay.includes(t))) return false;
        }
        return true;
      });

      const sliced = matches.slice(0, limit);
      sliced.forEach((m) => referencedMap.set(m.productId, m));

      return {
        totalMatching: matches.length,
        items: sliced.map((i) => ({
          productId: i.productId,
          sku: i.sku,
          productName: i.productName,
          brand: i.brand,
          categoryName: i.categoryName,
          totalQuantity: i.totalQuantity,
          reservedQuantity: i.reservedQuantity,
          availableQuantity: i.availableQuantity,
          minThreshold: i.minThreshold,
          status: i.status,
          priceInr: i.priceInr,
        })),
      };
    }

    if (name === 'get_recent_stock_movements') {
      const idOrSku = String(args.productIdOrSku || '').trim();
      const limit = Math.max(1, Math.min(30, Math.floor(Number(args.limit) || 15)));
      let productId: string | undefined;
      if (idOrSku) {
        const hit = await getInventoryByProductOrSku(idOrSku);
        if (hit) {
          productId = hit.productId;
          referencedMap.set(hit.productId, hit);
        }
      }
      const moves = await listStockMovements(limit, productId);
      return {
        movements: moves.map((m) => ({
          id: m.id,
          sku: m.sku,
          productName: m.productName,
          movementType: m.movementType,
          quantityDelta: m.quantityDelta,
          previousAvailable: m.previousAvailable,
          newAvailable: m.newAvailable,
          reason: m.reason,
          source: m.source,
          performedBy: m.performedBy,
          createdAt: m.createdAt,
        })),
      };
    }

    if (name === 'propose_stock_change') {
      const productIdOrSku = String(args.productIdOrSku || '').trim();
      const opRaw = String(args.operation || '').trim() as InventoryOperation;
      const qty = Number(args.quantity);
      const reason = String(args.reason || '').trim();

      const res = await createPendingAiProposal({
        productIdOrSku,
        operation: opRaw,
        quantity: qty,
        reason,
        adminEmail: params.adminEmail,
      });

      if (res.ok && res.proposal) {
        pendingProposals.push(res.proposal);
        if (res.item) referencedMap.set(res.item.productId, res.item);
        return {
          status: 'proposal_created_pending_confirmation',
          proposal: res.proposal,
          note: 'Inform the administrator clearly about the before -> after quantities and remind them to click Confirm Stock Update in the confirmation card below.',
        };
      }
      return { status: 'error', error: res.error };
    }

    return { error: `Unknown tool: ${name}` };
  };

  const summary = await getInventorySummary();
  const allInventory = await listInventoryWithProducts();
  const lowOrOut = allInventory
    .filter((i) => i.status === 'low_stock' || i.status === 'out_of_stock')
    .slice(0, 15)
    .map(
      (i) =>
        `${i.sku} (${i.productName}): avail=${i.availableQuantity}, total=${i.totalQuantity}, threshold=${i.minThreshold}, status=${i.status}`
    )
    .join('\n');

  const compactSnapshot = allInventory
    .slice(0, 60)
    .map(
      (i) =>
        `- SKU:${i.sku} | ${i.productName} | Brand:${i.brand} | Avail:${i.availableQuantity} | Total:${i.totalQuantity} | Threshold:${i.minThreshold} | Status:${i.status}`
    )
    .join('\n');

  const systemInstruction = `You are Tharun AI Assistant — Inventory & Stock Operations Copilot for Tharun Scientifics administrators.
LIVE INVENTORY SUMMARY:
- Total SKUs: ${summary.totalSkus}
- Total Units: ${summary.totalUnits} (Available: ${summary.totalAvailableUnits}, Reserved: ${summary.totalReservedUnits})
- In Stock: ${summary.inStockCount}, Low Stock: ${summary.lowStockCount}, Out of Stock: ${summary.outOfStockCount}, Unconfirmed: ${summary.unconfirmedCount}

LOW / OUT-OF-STOCK ITEMS:
${lowOrOut || '(None currently)'}

LIVE INVENTORY SNAPSHOT (First 60 SKUs):
${compactSnapshot || '(No products in inventory yet)'}

CRITICAL OPERATIONAL & SAFETY RULES:
1. You NEVER modify stock directly. Any stock change MUST go through the \`propose_stock_change\` tool, which creates a pending confirmation proposal card for the admin.
2. NEVER invent SKUs, product names, or stock counts. Always ground facts in tool responses or the live snapshot above.
3. If the admin asks a question ("How many flasks left?", "Show low stock items", "Recent stock movements?"), use \`query_inventory\` or \`get_recent_stock_movements\` and answer clearly with exact numbers.
4. If the admin asks to add, deduct, set stock, or update threshold (e.g. "Add 20 units to TS-GLA-0001" or "Set threshold of X to 10"), first verify the SKU exists using \`query_inventory\` if uncertain, then call \`propose_stock_change\`.
5. Always summarize the exact current stock -> proposed stock and remind the admin to click Confirm in the pending card. Never claim stock has already been updated before confirmation.`;

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [
    ...normalizeChatHistory(params.history, params.message, 8),
    { role: 'user', parts: [{ text: params.message.trim() }] },
  ];

  let response: GenerateContentResponse = await generateContentWithFallback(ai, (model) => ({
    model,
    contents,
    config: {
      systemInstruction,
      tools: [
        {
          functionDeclarations: [
            queryInventoryTool,
            getRecentMovementsTool,
            proposeStockChangeTool,
          ],
        },
      ],
    },
  }));

  for (let round = 0; round < 3; round++) {
    const calls = response.functionCalls;
    if (!calls || calls.length === 0) break;

    const modelParts = response.candidates?.[0]?.content?.parts || [
      ...calls.map((fc) => ({ functionCall: fc })),
    ];
    contents.push({
      role: 'model',
      parts: modelParts as Array<Record<string, unknown>>,
    });

    const responseParts: Array<Record<string, unknown>> = [];
    for (const fc of calls) {
      const toolOut = await executeTool(
        fc.name || '',
        (fc.args as Record<string, unknown>) || {}
      );
      responseParts.push({
        functionResponse: {
          name: fc.name,
          response: toolOut,
        },
      });
    }
    contents.push({ role: 'user', parts: responseParts });

    response = await generateContentWithFallback(ai, (model) => ({
      model,
      contents,
      config: {
        systemInstruction,
        tools: [
          {
            functionDeclarations: [
              queryInventoryTool,
              getRecentMovementsTool,
              proposeStockChangeTool,
            ],
          },
        ],
      },
    }));
  }

  let finalReply = (response.text || '').trim();
  if (!finalReply) {
    const summaryPass = await generateContentWithFallback(ai, (model) => ({
      model,
      contents,
      config: { systemInstruction },
    }));
    finalReply = (summaryPass.text || '').trim();
  }

  if (referencedMap.size < 8 && finalReply) {
    const lowerReply = finalReply.toLowerCase();
    for (const item of allInventory) {
      if (referencedMap.size >= 8) break;
      if (lowerReply.includes(item.sku.toLowerCase())) {
        referencedMap.set(item.productId, item);
      }
    }
  }

  return {
    reply: finalReply || 'Completed live inventory lookup.',
    pendingProposals,
    referencedInventory: Array.from(referencedMap.values()).slice(0, 8),
  };
}

export async function confirmAiStockProposal(
  proposalId: string,
  adminEmail: string
): Promise<{ proposal: AiStockProposal; item: InventoryItem; movement: StockMovement }> {
  return getDataStore().confirmAiStockProposalAtomic(proposalId, adminEmail);
}

export async function cancelAiStockProposal(proposalId: string): Promise<AiStockProposal> {
  return getDataStore().cancelAiStockProposal(proposalId);
}
