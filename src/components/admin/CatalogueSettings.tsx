'use client';

/**
 * Catalogue Settings — global size and colour management.
 *
 * Full CRUD for global sizes and colours with duplicate prevention,
 * enable/disable, display ordering, and default-size seeding.
 * Calls server actions in @/lib/admin-catalogue.
 */

import { useState, useEffect } from 'react';
import { AdminIcon } from '@/components/admin/AdminIcon';
import {
  getAdminSizes,
  createSize,
  updateSize,
  deleteSize,
  getAdminColours,
  createColour,
  updateColour,
  deleteColour,
  ensureDefaultSizes,
  type AdminSize,
  type AdminColour,
} from '@/lib/admin-catalogue';

type Mode = 'idle' | 'adding' | 'editing';

function CatalogueSettings() {
  const [sizes, setSizes] = useState<AdminSize[]>([]);
  const [colours, setColours] = useState<AdminColour[]>([]);
  const [sizeMode, setSizeMode] = useState<Mode>('idle');
  const [colourMode, setColourMode] = useState<Mode>('idle');
  const [editingSizeId, setEditingSizeId] = useState<string | null>(null);
  const [editingColourId, setEditingColourId] = useState<string | null>(null);
  const [newSizeName, setNewSizeName] = useState('');
  const [newColourName, setNewColourName] = useState('');
  const [newColourHex, setNewColourHex] = useState('#ffffff');
  const [editSizeName, setEditSizeName] = useState('');
  const [editColourName, setEditColourName] = useState('');
  const [editColourHex, setEditColourHex] = useState('#ffffff');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setError(null);
    try {
      const [sizeList, colourList] = await Promise.all([
        getAdminSizes(),
        getAdminColours(),
      ]);
      setSizes(sizeList);
      setColours(colourList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load catalogue settings');
      } finally {
        setSeeding(false);
      }
  }

  // ---- Sizes ----

  async function handleAddSize(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await createSize(newSizeName);
      setNewSizeName('');
      setSizeMode('idle');
      await load();
      setSuccess('Size added.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add size');
    }
  }

  async function handleSaveSize(id: string, e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await updateSize(id, { name: editSizeName });
      setEditingSizeId(null);
      setEditSizeName('');
      await load();
      setSuccess('Size updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update size');
    }
  }

  async function handleDeleteSize(id: string) {
    if (!window.confirm('Delete this size? Deletion is blocked if any product or variant still uses it. Disable it instead if you only want to hide it.')) return;
    setError(null);
    try {
      await deleteSize(id);
      await load();
      setSuccess('Size deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete size');
    }
  }

  async function handleToggleSize(id: string, isActive: boolean) {
    setError(null);
    try {
      await updateSize(id, { is_active: !isActive });
      await load();
      setSuccess(`Size ${!isActive ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update size');
    }
  }

  // ---- Colours ----

  async function handleAddColour(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await createColour(newColourName, newColourHex);
      setNewColourName('');
      setNewColourHex('#ffffff');
      setColourMode('idle');
      await load();
      setSuccess('Colour added.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add colour');
    }
  }

  async function handleSaveColour(id: string, e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await updateColour(id, { name: editColourName, hex: editColourHex });
      setEditingColourId(null);
      setEditColourName('');
      setEditColourHex('#ffffff');
      await load();
      setSuccess('Colour updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update colour');
    }
  }

  async function handleDeleteColour(id: string) {
    if (!window.confirm('Delete this colour? Deletion is blocked if any product or variant still uses it. Disable it instead if you only want to hide it.')) return;
    setError(null);
    try {
      await deleteColour(id);
      await load();
      setSuccess('Colour deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete colour');
    }
  }

  async function handleToggleColour(id: string, isActive: boolean) {
    setError(null);
    try {
      await updateColour(id, { is_active: !isActive });
      await load();
      setSuccess(`Colour ${!isActive ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update colour');
    }
  }

  async function applyReorder<T extends { id: string; display_order: number }>(
    items: T[],
    movedId: string,
    direction: -1 | 1,
    save: (id: string, displayOrder: number) => Promise<void>,
  ): Promise<T[]> {
    const index = items.findIndex((item) => item.id === movedId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= items.length) return items;

    const next = [...items];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);

    for (let i = 0; i < next.length; i += 1) {
      if (next[i].display_order !== i) {
        await save(next[i].id, i);
      }
    }
    return next;
  }

  async function handleMoveSize(id: string, direction: -1 | 1) {
    setError(null);
    try {
      const next = await applyReorder(
        sizes,
        id,
        direction,
        (sizeId, displayOrder) => updateSize(sizeId, { display_order: displayOrder }),
      );
      setSizes(next);
      setSuccess('Size order updated.');
    } catch (err) {
      try {
        await load();
      } catch {
        // Preserve the original error below.
      }
      setError(err instanceof Error ? err.message : 'Failed to reorder size');
    }
  }

  async function handleMoveColour(id: string, direction: -1 | 1) {
    setError(null);
    try {
      const next = await applyReorder(
        colours,
        id,
        direction,
        (colourId, displayOrder) => updateColour(colourId, { display_order: displayOrder }),
      );
      setColours(next);
      setSuccess('Colour order updated.');
    } catch (err) {
      try {
        await load();
      } catch {
        // Preserve the original error below.
      }
      setError(err instanceof Error ? err.message : 'Failed to reorder colour');
    }
  }

  // ---- Default sizes ----

  async function handleSeedDefaults() {
    setSeeding(true);
    setError(null);
    try {
      const result = await ensureDefaultSizes();
      await load();
      setSuccess(`Default sizes ensured — ${result.created} created.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to seed default sizes');
    } finally {
      setSeeding(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
      {error && (
        <div className="mb-6 rounded-xl border border-brand-burgundy/30 bg-brand-burgundy/5 px-4 py-3 text-sm text-brand-burgundy">
          {error}
        </div>
      )}
      {success && (
        <div className="mb-6 rounded-xl border border-brand-antiqueGold/30 bg-brand-antiqueGold/5 px-4 py-3 text-sm text-brand-antiqueGoldDark">
          {success}
        </div>
      )}

      {/* Sizes */}
      <section className="mb-12">
        <div className="flex flex-col sm:flex-row sm:items-end sm:gap-4 mb-6">
          <div>
            <h2 className="font-display text-2xl font-light uppercase tracking-[0.02em] text-brand-espresso">
              Sizes
            </h2>
            <p className="mt-1 text-sm text-brand-espresso/60">
              Global clothing sizes shared across all products.
            </p>
          </div>
          <div className="mt-4 sm:mt-0">
            <button
              type="button"
              onClick={handleSeedDefaults}
              disabled={seeding}
              className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-xs font-medium transition-colors ${
                seeding
                  ? 'border-brand-espresso/30 bg-white/5 text-brand-espresso/40 cursor-not-allowed'
                  : 'border-brand-antiqueGold/40 text-brand-antiqueGoldDark hover:border-brand-antiqueGold hover:bg-brand-cream'
              }`}
            >
              {seeding ? (
                <AdminIcon name="spinner" size={14} className="animate-spin" />
              ) : (
                <AdminIcon name="plus" size={14} />
              )}
              Seed Default Sizes
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-brand-antiqueGold/20 bg-white px-5 py-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:gap-4 mb-4">
            {sizeMode === 'adding' ? (
              <form onSubmit={handleAddSize} className="flex flex-col sm:flex-row sm:items-center gap-3 w-full sm:w-auto">
                <input
                  type="text"
                  value={newSizeName}
                  onChange={(e) => setNewSizeName(e.target.value)}
                  placeholder="e.g. XS, S, M..."
                  className="flex-1 rounded-md border border-brand-espresso/10 bg-white px-3 py-1.5 text-sm text-brand-espresso placeholder:text-brand-espresso/35 transition-colors focus:border-brand-antiqueGold focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-md bg-brand-espresso px-4 py-2 text-xs font-medium text-brand-ivory transition-colors hover:bg-brand-espressoLight"
                >
                  <AdminIcon name="check" size={13} />
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setSizeMode('idle')}
                  className="inline-flex items-center gap-2 rounded-md p-2 text-brand-espresso/40 transition-colors hover:bg-brand-burgundy/5 hover:text-brand-burgundy"
                >
                  <AdminIcon name="close" size={13} />
                </button>
              </form>
            ) : (
              <>
                <span className="text-[0.625rem] font-medium uppercase tracking-[0.3em] text-brand-antiqueGoldDark">
                  {sizes.length} size{sizes.length !== 1 ? 's' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setSizeMode('adding')}
                  className="inline-flex items-center gap-2 rounded-lg border border-brand-antiqueGold/40 px-3 py-2 text-xs font-medium text-brand-antiqueGoldDark transition-colors hover:border-brand-antiqueGold hover:bg-brand-cream"
                >
                  <AdminIcon name="plus" size={13} /> Add Size
                </button>
              </>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-brand-antiqueGold/10">
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Name</th>
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Status</th>
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Order</th>
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sizes.map((size) => {
                  const isEditing = editingSizeId === size.id;
                  return (
                    <tr key={size.id} className="border-b border-brand-antiqueGold/5 last:border-0">
                      {isEditing ? (
                        <td colSpan={4}>
                          <form onSubmit={(e) => handleSaveSize(size.id, e)} className="flex flex-col sm:flex-row sm:items-center gap-3 pt-3 pb-2">
                            <input
                              type="text"
                              value={editSizeName}
                              onChange={(e) => setEditSizeName(e.target.value)}
                              autoFocus
                              className="flex-1 rounded-md border border-brand-espresso/10 bg-white px-3 py-1.5 text-sm text-brand-espresso transition-colors focus:border-brand-antiqueGold focus:outline-none"
                            />
                            <button
                              type="submit"
                              className="inline-flex items-center gap-2 rounded-md bg-brand-espresso px-4 py-2 text-xs font-medium text-brand-ivory transition-colors hover:bg-brand-espressoLight"
                            >
                              <AdminIcon name="check" size={13} /> Save
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSizeId(null);
                                setEditSizeName('');
                              }}
                              className="inline-flex items-center gap-2 rounded-md p-2 text-brand-espresso/40 transition-colors hover:bg-brand-burgundy/5 hover:text-brand-burgundy"
                            >
                              <AdminIcon name="close" size={13} />
                            </button>
                          </form>
                        </td>
                      ) : (
                        <>
                          <td className="py-3 font-medium text-brand-espresso">{size.name}</td>
                          <td className="py-3">
                            <button
                              type="button"
                              onClick={() => handleToggleSize(size.id, size.is_active)}
                              className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-[0.625rem] font-medium transition-colors ${
                                size.is_active
                                  ? 'bg-brand-antiqueGold/10 text-brand-antiqueGoldDark border border-brand-antiqueGold/30'
                                  : 'bg-brand-burgundy/10 text-brand-burgundy border border-brand-burgundy/30'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  size.is_active ? 'bg-brand-antiqueGoldDark' : 'bg-brand-burgundy'
                                }`}
                              />
                              {size.is_active ? 'Active' : 'Disabled'}
                            </button>
                          </td>
                          <td className="py-3 text-brand-espresso/50">{size.display_order}</td>
                          <td className="py-3 flex gap-1">
                            <button
                              type="button"
                              onClick={() => handleMoveSize(size.id, -1)}
                              disabled={sizes.findIndex((s) => s.id === size.id) === 0}
                              className="rounded-md p-1.5 text-brand-espresso/40 transition-colors hover:bg-brand-antiqueGold/10 disabled:opacity-30"
                              title="Move up"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveSize(size.id, 1)}
                              disabled={sizes.findIndex((s) => s.id === size.id) === sizes.length - 1}
                              className="rounded-md p-1.5 text-brand-espresso/40 transition-colors hover:bg-brand-antiqueGold/10 disabled:opacity-30"
                              title="Move down"
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSizeId(size.id);
                                setEditSizeName(size.name);
                              }}
                              className="rounded-md p-1.5 text-brand-antiqueGoldDark transition-colors hover:bg-brand-antiqueGold/10"
                              title="Edit size"
                            >
                              <AdminIcon name="edit" size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSize(size.id)}
                              className="rounded-md p-1.5 text-brand-burgundy/60 transition-colors hover:bg-brand-burgundy/10"
                              title="Delete size"
                            >
                              <AdminIcon name="close" size={14} />
                            </button>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
                {sizes.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-brand-espresso/40">
                      No sizes yet. Add your first size or seed defaults.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Colours */}
      <section>
        <div className="flex flex-col sm:flex-row sm:items-end sm:gap-4 mb-6">
          <div>
            <h2 className="font-display text-2xl font-light uppercase tracking-[0.02em] text-brand-espresso">
              Colours
            </h2>
            <p className="mt-1 text-sm text-brand-espresso/60">
              Global colour palette with swatch hex values shared across all products.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-brand-antiqueGold/20 bg-white px-5 py-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:gap-4 mb-4">
            {colourMode === 'adding' ? (
              <form onSubmit={handleAddColour} className="flex flex-col sm:flex-row sm:items-center gap-3 w-full sm:w-auto">
                <input
                  type="text"
                  value={newColourName}
                  onChange={(e) => setNewColourName(e.target.value)}
                  placeholder="e.g. Emerald, Maroon, Gold..."
                  className="flex-1 rounded-md border border-brand-espresso/10 bg-white px-3 py-1.5 text-sm text-brand-espresso placeholder:text-brand-espresso/35 transition-colors focus:border-brand-antiqueGold focus:outline-none"
                />
                <input
                  type="color"
                  value={newColourHex}
                  onChange={(e) => setNewColourHex(e.target.value)}
                  className="rounded-md border-0 bg-transparent px-2 py-1.5 cursor-pointer h-8 w-8"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-md bg-brand-espresso px-4 py-2 text-xs font-medium text-brand-ivory transition-colors hover:bg-brand-espressoLight"
                >
                  <AdminIcon name="check" size={13} />
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setColourMode('idle')}
                  className="inline-flex items-center gap-2 rounded-md p-2 text-brand-espresso/40 transition-colors hover:bg-brand-burgundy/5 hover:text-brand-burgundy"
                >
                  <AdminIcon name="close" size={13} />
                </button>
              </form>
            ) : (
              <>
                <span className="text-[0.625rem] font-medium uppercase tracking-[0.3em] text-brand-antiqueGoldDark">
                  {colours.length} colour{colours.length !== 1 ? 's' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setColourMode('adding')}
                  className="inline-flex items-center gap-2 rounded-lg border border-brand-antiqueGold/40 px-3 py-2 text-xs font-medium text-brand-antiqueGoldDark transition-colors hover:border-brand-antiqueGold hover:bg-brand-cream"
                >
                  <AdminIcon name="plus" size={13} /> Add Colour
                </button>
              </>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-brand-antiqueGold/10">
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Swatch</th>
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Name</th>
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Hex</th>
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Status</th>
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Order</th>
                  <th className="pb-2.5 font-medium text-brand-espresso/50 uppercase tracking-[0.2em] text-[0.625rem]">Actions</th>
                </tr>
              </thead>
              <tbody>
                {colours.map((colour) => {
                  const isEditing = editingColourId === colour.id;
                  return (
                    <tr key={colour.id} className="border-b border-brand-antiqueGold/5 last:border-0">
                      {isEditing ? (
                        <td colSpan={6}>
                          <form onSubmit={(e) => handleSaveColour(colour.id, e)} className="flex flex-col sm:flex-row sm:items-center gap-3 pt-3 pb-2 w-full sm:w-auto">
                            <input
                              type="text"
                              value={editColourName}
                              onChange={(e) => setEditColourName(e.target.value)}
                              autoFocus
                              className="flex-1 rounded-md border border-brand-espresso/10 bg-white px-3 py-1.5 text-sm text-brand-espresso transition-colors focus:border-brand-antiqueGold focus:outline-none"
                            />
                            <input
                              type="color"
                              value={editColourHex}
                              onChange={(e) => setEditColourHex(e.target.value)}
                              className="rounded-md border-0 bg-transparent px-2 py-1.5 cursor-pointer h-8 w-8"
                            />
                            <input
                              type="text"
                              value={editColourHex}
                              onChange={(e) => setEditColourHex(e.target.value)}
                              placeholder="#ffffff"
                              className="ml-2 rounded-md border border-brand-espresso/10 bg-white px-3 py-1.5 text-sm text-brand-espresso transition-colors focus:border-brand-antiqueGold focus:outline-none"
                            />
                            <button
                              type="submit"
                              className="inline-flex items-center gap-2 rounded-md bg-brand-espresso px-4 py-2 text-xs font-medium text-brand-ivory transition-colors hover:bg-brand-espressoLight"
                            >
                              <AdminIcon name="check" size={13} /> Save
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingColourId(null);
                                setEditColourName('');
                                setEditColourHex('#ffffff');
                              }}
                              className="inline-flex items-center gap-2 rounded-md p-2 text-brand-espresso/40 transition-colors hover:bg-brand-burgundy/5 hover:text-brand-burgundy"
                            >
                              <AdminIcon name="close" size={13} />
                            </button>
                          </form>
                        </td>
                      ) : (
                        <>
                          <td className="py-3">
                            <span
                              className="inline-block h-6 w-6 rounded-full border border-brand-antiqueGold/40"
                              style={{ backgroundColor: colour.hex }}
                            />
                          </td>
                          <td className="py-3 font-medium text-brand-espresso">{colour.name}</td>
                          <td className="py-3 text-brand-espresso/50">{colour.hex}</td>
                          <td className="py-3">
                            <button
                              type="button"
                              onClick={() => handleToggleColour(colour.id, colour.is_active)}
                              className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-[0.625rem] font-medium transition-colors ${
                                colour.is_active
                                  ? 'bg-brand-antiqueGold/10 text-brand-antiqueGoldDark border border-brand-antiqueGold/30'
                                  : 'bg-brand-burgundy/10 text-brand-burgundy border border-brand-burgundy/30'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  colour.is_active ? 'bg-brand-antiqueGoldDark' : 'bg-brand-burgundy'
                                }`}
                              />
                              {colour.is_active ? 'Active' : 'Disabled'}
                            </button>
                          </td>
                          <td className="py-3 text-brand-espresso/50">{colour.display_order}</td>
                          <td className="py-3 flex gap-1">
                            <button
                              type="button"
                              onClick={() => handleMoveColour(colour.id, -1)}
                              disabled={colours.findIndex((c) => c.id === colour.id) === 0}
                              className="rounded-md p-1.5 text-brand-espresso/40 transition-colors hover:bg-brand-antiqueGold/10 disabled:opacity-30"
                              title="Move up"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveColour(colour.id, 1)}
                              disabled={colours.findIndex((c) => c.id === colour.id) === colours.length - 1}
                              className="rounded-md p-1.5 text-brand-espresso/40 transition-colors hover:bg-brand-antiqueGold/10 disabled:opacity-30"
                              title="Move down"
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingColourId(colour.id);
                                setEditColourName(colour.name);
                                setEditColourHex(colour.hex);
                              }}
                              className="rounded-md p-1.5 text-brand-antiqueGoldDark transition-colors hover:bg-brand-antiqueGold/10"
                              title="Edit colour"
                            >
                              <AdminIcon name="edit" size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteColour(colour.id)}
                              className="rounded-md p-1.5 text-brand-burgundy/60 transition-colors hover:bg-brand-burgundy/10"
                              title="Delete colour"
                            >
                              <AdminIcon name="close" size={14} />
                            </button>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
                {colours.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-brand-espresso/40">
                      No colours yet. Add your first colour.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}

export default CatalogueSettings;
