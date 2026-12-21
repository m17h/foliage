/**
 * World-building rows of an object's menu (the Objects panel's right-click
 * menu and the viewport's): save as reusable, the copy's commands, group,
 * placing helpers, align, replace with, lock. Every row is a command, so it
 * shows the same label and shortcut as in Find.
 */
import type { ComponentType, ReactNode } from 'react'
import { AlignHorizontalJustifyStart, AtSign, ArrowDownToLine, Boxes, Dices, Group, Link2Off, Lock, PackagePlus, PencilRuler, Repeat, Replace, Rotate3d, SquareSplitHorizontal, SquareStack, Ungroup, Unlock, Eye, EyeOff } from 'lucide-react'
import {
  ContextMenuCheckboxItem,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  type IconSource,
} from '@/components/ui'
import { canRun, getCommand, runCommand, shortcutOf, type CommandId } from '@/shell/commands'
import { useSceneStore } from '@/store/scene'
import { KIT_ITEMS } from '@shared/objects/kit'
import { useStarterKitShown } from './AssetBits'
import { useObjectLibrary } from '../library'
import { copyInfo, replaceSelection } from '../actions'
import { tagSelection } from '@/tags/selection'
import { isLocked, isBackdrop, toggleBackdrop } from '../commands'

type ItemProps = { icon?: IconSource; shortcut?: string; disabled?: boolean; onSelect?: () => void; children?: ReactNode; 'data-testid'?: string }
const Item = ContextMenuItem as ComponentType<ItemProps>

function Command({ id, icon, label }: { id: CommandId; icon?: IconSource; label?: string }) {
  return (
    <Item icon={icon} shortcut={shortcutOf(id)} disabled={!canRun(id)} onSelect={() => runCommand(id)} data-testid={`menu-${id}`}>
      {label ?? getCommand(id).label}
    </Item>
  )
}

/** `where`: the viewport menu also has Hide (the Objects panel has its own eye). */
export function ObjectMenuItems({ where }: { where: 'objects' | 'viewport' }) {
  const selection = useSceneStore((s) => s.selection)
  const doc = useSceneStore((s) => s.doc)
  const docs = useObjectLibrary((s) => s.docs)
  // Every hook before the early return: React needs the same hooks on every render.
  const kitShown = useStarterKitShown()
  const primary = selection[selection.length - 1]
  if (!primary || !doc) return null
  const info = copyInfo(doc, primary)
  const locked = isLocked(primary)
  const enabled = doc.entities.find((e) => e.id === primary)?.enabled !== false
  const showsModel = !!doc.entities.find((e) => e.id === primary)?.components.model?.file
  const objects = Object.entries(docs).sort((a, b) => a[1].name.localeCompare(b[1].name))
  return (
    <>
      <ContextMenuSeparator />
      <Item icon={AtSign} onSelect={() => void tagSelection()} data-testid="menu-tag">
        Tag for AI
      </Item>
      <ContextMenuSeparator />
      {info ? (
        <>
          <Command id="world.editOriginal" icon={PencilRuler} label={`Edit original (${info.name})`} />
          <Command id="world.selectCopies" icon={SquareStack} />
          {info.rootId === primary ? <Command id="world.unlink" icon={Link2Off} /> : null}
        </>
      ) : (
        <Command id="world.saveReusable" icon={PackagePlus} />
      )}
      <ContextMenuSeparator />
      <Command id="world.group" icon={Group} />
      <Command id="world.ungroup" icon={Ungroup} />
      {showsModel ? <Command id="world.split" icon={SquareSplitHorizontal} /> : null}
      <ContextMenuSub>
        <ContextMenuSubTrigger icon={Boxes}>Place</ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-56">
          <Command id="world.dropToGround" icon={ArrowDownToLine} />
          <Command id="world.randomTurn" icon={Rotate3d} />
          <Command id="world.randomSize" icon={Dices} />
          <Command id="world.repeat" icon={Repeat} />
        </ContextMenuSubContent>
      </ContextMenuSub>
      {selection.length > 1 ? (
        <ContextMenuSub>
          <ContextMenuSubTrigger icon={AlignHorizontalJustifyStart}>Align</ContextMenuSubTrigger>
          <ContextMenuSubContent className="min-w-60">
            <Command id="world.alignLeft" />
            <Command id="world.alignCenterX" />
            <Command id="world.alignFront" />
            <Command id="world.alignCenterZ" />
            <Command id="world.alignBottom" />
            <ContextMenuSeparator />
            <Command id="world.distributeX" />
            <Command id="world.distributeZ" />
          </ContextMenuSubContent>
        </ContextMenuSub>
      ) : null}
      <ContextMenuSub>
        <ContextMenuSubTrigger icon={Replace}>Replace with</ContextMenuSubTrigger>
        <ContextMenuSubContent className="max-h-96 min-w-52 overflow-y-auto">
          {objects.map(([path, d]) => (
            <Item key={path} onSelect={() => void replaceSelection(path)}>
              {d.name}
            </Item>
          ))}
          {objects.length && kitShown ? <ContextMenuSeparator /> : null}
          {KIT_ITEMS.filter((k) => kitShown && !objects.some(([, d]) => d.name === k.name)).map((k) => (
            <Item key={k.path} onSelect={() => void replaceSelection(k.path)}>
              {k.name}
            </Item>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      {where === 'viewport' ? <Command id="world.hide" icon={enabled ? EyeOff : Eye} label={enabled ? 'Hide' : 'Show'} /> : null}
      <Command id="world.lock" icon={locked ? Unlock : Lock} label={locked ? 'Unlock' : 'Lock'} />
      <ContextMenuCheckboxItem checked={isBackdrop(primary)} onCheckedChange={(on) => toggleBackdrop(selection, on === true)} data-testid="menu-world.backdrop">
        Backdrop (clicks go through while paused)
      </ContextMenuCheckboxItem>
    </>
  )
}
