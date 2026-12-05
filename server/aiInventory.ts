import crypto from 'crypto';
import { type FunctionDeclaration, type GenerateContentResponse, Type } from '@google/genai';
import {
  generateContentWithFallback,
  getServerGeminiClient,
  normalizeChatHistory,
} from './aiUtils.ts';
import { db } from './db.ts';
import {
  applyInventoryMutation,
  getInventoryByProductOrSku,
  getInventorySummary,
  InventoryError,
  type InventoryOperation,
  listInventoryWithProducts,
  listStockMovements,
} from './inventory.ts';
import type { AiStockProposal, InventoryItem, StockMovement } from '../src/types/store.ts';

const queryInventoryTool: FunctionDeclaration = {
  name: 'query_inventory',
  description:
    'Search and filter live physical inventory records from SQLite by keyword, SKU, brand, category, or stock status.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: { type: Type.STRING, description: 'Optional keyword matching product name, SKU, brand, or category.' },
      brand: { type: Type.STRING, description: 'Optional exact or partial brand name.' },
      category: { type: Type.STRING, description: 'Optional category name.' },
      status: {
        type: Type.STRING,
        description: 'Optional status filter: all | in_stock | low_stock | out_of_stock | unconfirmed',
      },
      limit: { type: Type.INTEGER, description: 'Maximum rows to return (default 20, max 50).' },
    },
  },
};

const getInventorySummaryTool: FunctionDeclaration = {
  name: 'get_inventory_summary',
  description:
    'Get aggregate inventory summary: total SKUs, total units, low-stock products, out-of-stock products, and brand breakdown.',
  parameters: {
    type: Type.OBJECT,
    properties: {},
  },
};

const getStockMovementsTool: FunctionDeclaration = {
  name: 'get_stock_movements',
  description:
    'Read stock-in and stock-out movement audit history from SQLite, optionally filtered by product ID or SKU.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      skuOrProductId: { type: Type.STRING, description: 'Optional product ID or SKU.' },
      limit: { type: Type.INTEGER, description: 'Max movement entries to retrieve (default 15, max 40).' },
    },
  },
};

const proposeStockChangeTool: FunctionDeclaration = {
  name: 'propose_stock_change',
  description:
    'Create a pending confirmation proposal to add stock (stock_in), record stock-out (stock_out), set exact total quantity (set_quantity), or update minimum stock threshold (set_threshold). This NEVER writes to inventory directly; the Admin must click Confirm.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      skuOrProductId: { type: Type.STRING, description: 'Exact SKU or product ID from inventory.' },
      operation: {
        type: Type.STRING,
        description: 'One of: stock_in, stock_out, set_quantity, set_threshold',
      },
      quantity: {
        type: Type.INTEGER,
        description: 'Non-negative integer delta (for stock_in/stock_out) or new value (for set_quantity/set_threshold).',
      },
      reason: {
        type: Type.STRING,
        description: 'Clear reason or reference for the stock movement log.',
      },
    },
    required: ['skuOrProductId', 'operation', 'quantity', 'reason'],
  },
};

function rowToProposal(r: Record<string, unknown>): AiStockProposal {
  return {
    id: String(r.id),
    productId: String(r.productId),
    sku: String(r.sku),
    productName: String(r.productName),
    operation: String(r.operation) as AiStockProposal['operation'],
    quantity: Number(r.quantity),
    currentTotal: Number(r.currentTotal),
    currentAvailable: Number(r.currentAvailable),
    proposedTotal: Number(r.proposedTotal),
    proposedAvailable: Number(r.proposedAvailable),
    currentThreshold: Number(r.currentThreshold),
    proposedThreshold: Number(r.proposedThreshold),
    reason: String(r.reason || ''),
    status: String(r.status) as AiStockProposal['status'],
    proposedBy: String(r.proposedBy),
    createdAt: String(r.createdAt),
    expiresAt: String(r.expiresAt),
    confirmedAt: r.confirmedAt ? String(r.confirmedAt) : undefined,
    confirmedBy: r.confirmedBy ? String(r.confirmedBy) : undefined,
  };
}

function createPendingProposal(params: {
  skuOrProductId: string;
  operation: InventoryOperation;
  quantity: number;
  reason: string;
  adminEmail: string;
}): { ok: boolean; proposal?: AiStockProposal; error?: string } {
  const item = getInventoryByProductOrSku(params.skuOrProductId);
  if (!item) {
    return {
      ok: false,
      error: `Product "${params.skuOrProductId}" was not found in the inventory database.`,
    };
  }

  if (!Number.isFinite(params.quantity) || !Number.isInteger(params.quantity) || params.quantity < 0) {
    return { ok: false, error: 'Quantity must be a non-negative whole number.' };
  }

  const qty = Math.floor(params.quantity);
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
        error: `Cannot propose stock-out of ${qty} units for ${item.productName} (${item.sku}): only ${item.availableQuantity} unit(s) currently available.`,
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

  db.prepare(`
    INSERT INTO ai_stock_proposals (
      id, productId, sku, productName, operation, quantity,
      currentTotal, currentAvailable, proposedTotal, proposedAvailable,
      currentThreshold, proposedThreshold, reason, status, proposedBy,
      createdAt, expiresAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    proposal.id,
    proposal.productId,
    proposal.sku,
    proposal.productName,
    proposal.operation,
    proposal.quantity,
    proposal.currentTotal,
    proposal.currentAvailable,
    proposal.proposedTotal,
    proposal.proposedAvailable,
    proposal.currentThreshold,
    proposal.proposedThreshold,
    proposal.reason,
    proposal.status,
    proposal.proposedBy,
    proposal.createdAt,
    proposal.expiresAt
  );

  return { ok: true, proposal };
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

  const executeTool = (name: string, args: Record<string, unknown>) => {
    if (name === 'query_inventory') {
      const q = String(args.query || '').trim().toLowerCase();
      const brand = String(args.brand || '').trim().toLowerCase();
      const category = String(args.category || '').trim().toLowerCase();
      const status = String(args.status || 'all').trim().toLowerCase();
      const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 20)));

      const all = listInventoryWithProducts();
      const broadQuery = !q || ['all', '*', 'products', 'inventory', 'stock', 'catalogue', 'catalog', 'items'].includes(q);

      const matches = all.filter((item) => {
        if (status !== 'all' && item.status !== status) return false;
        if (brand && !item.brand.toLowerCase().includes(brand)) return false;
        if (category && !item.categoryName.toLowerCase().includes(category)) return false;
        if (!broadQuery) {
          const hay = `${item.productName} ${item.sku} ${item.brand} ${item.categoryName}`.toLowerCase();
          const terms = q.split(/\s+/).filter(Boolean);
          if (!terms.every((t) => hay.includes(t))) return false;
        }
        return true;
      });

      const sliced = matches.slice(0, limit);
      sliced.forEach((item) => referencedMap.set(item.productId, item));
      return {
        totalMatched: matches.length,
        showing: sliced.length,
        items: sliced,
      };
    }

    if (name === 'get_inventory_summary') {
      const summary = getInventorySummary();
      const all = listInventoryWithProducts();
      const lowStock = all.filter((i) => i.status === 'low_stock');
      const outOfStock = all.filter((i) => i.status === 'out_of_stock' || i.status === 'unconfirmed');
      const byBrandMap = new Map<string, { brand: string; skuCount: number; totalUnits: number; availableUnits: number }>();

      for (const item of all) {
        const b = item.brand || 'Unspecified';
        const cur = byBrandMap.get(b) || { brand: b, skuCount: 0, totalUnits: 0, availableUnits: 0 };
        cur.skuCount++;
        cur.totalUnits += item.totalQuantity;
        cur.availableUnits += item.availableQuantity;
        byBrandMap.set(b, cur);
      }

      [...lowStock, ...outOfStock].slice(0, 12).forEach((i) => referencedMap.set(i.productId, i));
      return {
        summary,
        lowStockItems: lowStock.slice(0, 15),
        outOfStockItems: outOfStock.slice(0, 15),
        brands: Array.from(byBrandMap.values()).sort((a, b) => b.skuCount - a.skuCount).slice(0, 20),
      };
    }

    if (name === 'get_stock_movements') {
      const idOrSku = String(args.skuOrProductId || '').trim();
      const limit = Math.max(1, Math.min(40, Math.floor(Number(args.limit) || 15)));
      let productId: string | undefined;
      if (idOrSku) {
        const found = getInventoryByProductOrSku(idOrSku);
        if (!found) {
          return { found: false, movements: [], message: `No product found matching ${idOrSku}.` };
        }
        productId = found.productId;
        referencedMap.set(found.productId, found);
      }
      return {
        found: true,
        movements: listStockMovements(limit, productId),
      };
    }

    if (name === 'propose_stock_change') {
      const skuOrProductId = String(args.skuOrProductId || '').trim();
      const op = String(args.operation || '').trim() as InventoryOperation;
      const qty = Number(args.quantity);
      const reason = String(args.reason || '').trim();
      const out = createPendingProposal({
        skuOrProductId,
        operation: op,
        quantity: qty,
        reason,
        adminEmail: params.adminEmail,
      });
      if (out.ok && out.proposal) {
        pendingProposals.push(out.proposal);
        const item = getInventoryByProductOrSku(out.proposal.productId);
        if (item) referencedMap.set(item.productId, item);
      }
      return out;
    }

    return { error: `Unknown tool: ${name}` };
  };

  const allInventory = listInventoryWithProducts();
  const liveSummary = getInventorySummary();

  const byBrandMap = new Map<
    string,
    { brand: string; skuCount: number; totalUnits: number; availableUnits: number }
  >();
  for (const item of allInventory) {
    const b = item.brand || 'Unspecified';
    const cur = byBrandMap.get(b) || { brand: b, skuCount: 0, totalUnits: 0, availableUnits: 0 };
    cur.skuCount++;
    cur.totalUnits += item.totalQuantity;
    cur.availableUnits += item.availableQuantity;
    byBrandMap.set(b, cur);
  }
  const brandLines = Array.from(byBrandMap.values())
    .sort((a, b) => b.skuCount - a.skuCount)
    .slice(0, 25)
    .map((b) => `- ${b.brand}: ${b.skuCount} SKUs, ${b.totalUnits} total, ${b.availableUnits} avail`)
    .join('\n');

  const queryTerms = params.message
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((t) => t.length >= 2);
  const lowOrOutItems = allInventory.filter(
    (i) => i.status === 'low_stock' || i.status === 'out_of_stock' || i.status === 'unconfirmed'
  );
  const snapshotPool =
    allInventory.length <= 80
      ? allInventory
      : Array.from(
          new Map(
            [
              ...lowOrOutItems.slice(0, 30),
              ...allInventory
                .filter((i) => {
                  if (queryTerms.length === 0) return false;
                  const hay = `${i.productName} ${i.sku} ${i.brand} ${i.categoryName}`.toLowerCase();
                  return queryTerms.some((t) => hay.includes(t));
                })
                .slice(0, 40),
            ].map((item) => [item.productId, item])
          ).values()
        );

  const inventoryLines = snapshotPool
    .map(
      (i) =>
        `${i.sku} | ${i.productName} | ${i.brand || 'Unspecified'} | total:${i.totalQuantity} reserved:${i.reservedQuantity} avail:${i.availableQuantity} min:${i.minThreshold} | ${i.status}`
    )
    .join('\n');

  const systemInstruction = `You are "Tharun AI Assistant" inside the authenticated Tharun Scientifics Admin Portal.
Authenticated administrator: ${params.adminEmail}

LIVE SQLITE INVENTORY SNAPSHOT:
Summary: totalSkus=${liveSummary.totalSkus}, totalUnits=${liveSummary.totalUnits}, availableUnits=${liveSummary.totalAvailableUnits}, reservedUnits=${liveSummary.totalReservedUnits}, inStock=${liveSummary.inStockCount}, lowStock=${liveSummary.lowStockCount}, outOfStock=${liveSummary.outOfStockCount}, unconfirmed=${liveSummary.unconfirmedCount}
Brands:
${brandLines || '- No products found'}
${allInventory.length <= 80 ? 'Complete SKU Ledger' : `Matching / Attention SKUs (${snapshotPool.length} of ${allInventory.length})`} (SKU | Name | Brand | Quantities | Status):
${inventoryLines || '(empty inventory)'}

SIMPLE ACCURACY & CONFIRMATION RULES:
1. Help the admin search products, check actual stock quantities, identify low-stock or out-of-stock products, and add/update stock with confirmation.
2. For read-only questions already covered by the Live SQLite Inventory Snapshot above, answer directly and concisely from the exact numbers shown without redundant tool calls.
3. Call query_inventory only when searching for SKUs not listed above (in catalogues > 80 SKUs), and call get_stock_movements only when asked about movement history.
4. NEVER invent product names, SKUs, brand names, or stock quantities. Report exact SQLite database figures only.
5. For ANY stock-changing request (adding stock, recording stock-out, setting stock quantity, or updating minimum threshold), ALWAYS call propose_stock_change with the exact SKU, operation, integer quantity, and reason.
6. NEVER claim that stock has already been updated! State clearly that a confirmation card has been prepared (Product, SKU, Current -> Proposed Quantity, Reason) and ask the Admin to click "Confirm & Apply".`;

  const priorContents = normalizeChatHistory(params.history, params.message, 8);
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [
    ...priorContents,
    { role: 'user', parts: [{ text: params.message.trim() }] },
  ];

  const tools = [
    {
      functionDeclarations: [
        queryInventoryTool,
        getInventorySummaryTool,
        getStockMovementsTool,
        proposeStockChangeTool,
      ],
    },
  ];

  let finalReply = '';
  for (let step = 0; step < 4; step++) {
    const response: GenerateContentResponse = await generateContentWithFallback(ai, (model) => ({
      model,
      contents,
      config: { systemInstruction, tools },
    }));

    const calls = response.functionCalls;
    if (!calls || calls.length === 0) {
      finalReply = (response.text || '').trim();
      break;
    }

    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) {
      contents.push({
        role: 'model',
        parts: (modelContent.parts || []) as Array<Record<string, unknown>>,
      });
    }

    contents.push({
      role: 'user',
      parts: calls.map((call) => ({
        functionResponse: {
          id: call.id,
          name: call.name,
          response: executeTool(call.name || '', (call.args || {}) as Record<string, unknown>),
        },
      })),
    });
  }

  if (!finalReply) {
    const summaryPass: GenerateContentResponse = await generateContentWithFallback(ai, (model) => ({
      model,
      contents,
      config: { systemInstruction },
    }));
    finalReply = (summaryPass.text || '').trim();
  }

  // Also attach referenced live cards for SKUs cited directly from the snapshot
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

export function confirmAiStockProposal(
  proposalId: string,
  adminEmail: string
): { proposal: AiStockProposal; item: InventoryItem; movement: StockMovement } {
  const cleanId = proposalId.trim();
  if (!cleanId) {
    throw new InventoryError('Proposal ID is required.', 400);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare('SELECT * FROM ai_stock_proposals WHERE id = ? LIMIT 1')
      .get(cleanId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new InventoryError('Stock proposal not found.', 404);
    }

    const proposal = rowToProposal(row);
    if (proposal.status !== 'pending') {
      throw new InventoryError(`This proposal has already been ${proposal.status}.`, 400);
    }

    if (new Date(proposal.expiresAt).getTime() <= Date.now()) {
      db.prepare("UPDATE ai_stock_proposals SET status = 'expired' WHERE id = ?").run(cleanId);
      throw new InventoryError('This stock proposal expired (15-minute confirmation window). Ask Tharun AI Assistant to create a fresh proposal.', 400);
    }

    const mutated = applyInventoryMutation({
      productIdOrSku: proposal.productId,
      operation: proposal.operation,
      quantity: proposal.quantity,
      reason: proposal.reason,
      referenceId: proposal.id,
      source: 'ai_stock_manager',
      performedBy: adminEmail,
      movementTypeOverride: 'ai_confirmed',
      useTransaction: false,
    });

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE ai_stock_proposals
      SET status = 'confirmed', confirmedAt = ?, confirmedBy = ?
      WHERE id = ?
    `).run(now, adminEmail, cleanId);

    const updatedRow = db
      .prepare('SELECT * FROM ai_stock_proposals WHERE id = ?')
      .get(cleanId) as Record<string, unknown>;

    db.exec('COMMIT');
    return {
      proposal: rowToProposal(updatedRow),
      item: mutated.item,
      movement: mutated.movement,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}

export function cancelAiStockProposal(proposalId: string): AiStockProposal {
  const cleanId = proposalId.trim();
  const row = db
    .prepare('SELECT * FROM ai_stock_proposals WHERE id = ? LIMIT 1')
    .get(cleanId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new InventoryError('Stock proposal not found.', 404);
  }
  const proposal = rowToProposal(row);
  if (proposal.status === 'pending') {
    db.prepare("UPDATE ai_stock_proposals SET status = 'cancelled' WHERE id = ?").run(cleanId);
    proposal.status = 'cancelled';
  }
  return proposal;
}
