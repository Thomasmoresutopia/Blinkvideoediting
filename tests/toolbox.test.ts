import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { CORE } from '../src/agent/toolbox'
import { ROLES } from '../src/agent/roles'
import { COMMANDS } from '../src/core/commands'
const src = ['tools', 'ai-tools', 'app-tools', 'film-memory', 'film-tools', 'motion-tools', 'post-tools', 'story-tools', 'space-tools', 'job-tools'].map(f => readFileSync(new URL(`../src/agent/${f}.ts`, import.meta.url), 'utf8')).join('\n'), names = new Set([...src.matchAll(/\btool\(\s*'([a-z0-9_]+)'/g)].map(m => m[1])), label = readFileSync(new URL('../src/agent/session.ts', import.meta.url), 'utf8').match(/const LABEL[^\n]+/)![0]
it('chaque outil de la boîte courte existe', () => { for (const n of CORE) expect(names.has(n) || COMMANDS.has(n), n).toBe(true) })
it('chaque outil de la version 3 a un nom lisible dans la conversation', () => { for (const n of ['get_project_context', 'project_memory', 'explore_film', 'understand_rushes', 'search_shots', 'search_dialogue', 'find_reactions', 'compare_takes', 'analyze_continuity', 'annotate_shot', 'propose_rough_cut', 'story_board', 'create_edit_variant', 'compare_variants', 'verify_timeline', 'verify_render', 'mission', 'propose_edit', 'simulate_transaction', 'apply_transaction', 'revert_transaction']) { expect(names.has(n), n).toBe(true); expect(label.includes(`${n}:`), n).toBe(true) } })
it('chaque métier ne cite que des outils qui existent', () => { expect(Object.keys(ROLES)).toHaveLength(13); for (const [k, r] of Object.entries(ROLES)) for (const n of r.tools) expect(names.has(n) || COMMANDS.has(n), `${k} : ${n}`).toBe(true) })
it('les outils ajoutés en phase 9 et 10 ont un nom lisible', () => { for (const n of ['find_beats', 'place_object', 'camera_report', 'mend_camera', 'check_anchor', 'inspect_model', 'jobs', 'estimate_cost', 'inspect_selection', 'take_role']) { expect(names.has(n), n).toBe(true); expect(String(label), n).toContain(`${n}: '`) } })
