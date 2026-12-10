/**
 * A table's own settings (the toolbar's settings button and the side list's
 * menu): its name and icon, what one row is called, which field names a row
 * and which is its picture, how many share an inventory space, and under More
 * the name code uses, the file, duplicate and delete.
 */
import { useState } from 'react'
import { CopyPlus, FolderOpen, Trash2 } from 'lucide-react'
import { Button, Field, IconButton, InlineText, Input, More, NumberField, Select, Textarea } from '@/components/ui'
import { cn } from '@/lib/cn'
import { bridge } from '@/lib/bridge'
import { fileManagerName, useAppInfo } from '@/shell/platform'
import { DATA_ICONS, fieldLabel, oneOf, pictureField, singular, titleField, type DataIcon, type DataTable } from '@shared/game-data/format'
import { duplicateDataFile, setTableSettings } from './actions'
import { DATA_ICON, tintOf } from './icons'
import { removeDataFile, renameTableId } from './store'
import { useDataUi } from './ui-store'
import { TextValue } from './ValueControl'

export function IconGrid({ value, onPick }: { value: DataIcon | undefined; onPick: (icon: DataIcon) => void }) {
  return (
    <div role="radiogroup" aria-label="Icon" className="grid grid-cols-8 gap-0.5">
      {DATA_ICONS.map((icon) => {
        const Icon = DATA_ICON[icon]
        const on = (value ?? 'table') === icon
        return (
          <IconButton
            key={icon}
            role="radio"
            aria-checked={on}
            label={icon}
            tooltip={false}
            icon={<Icon size={14} strokeWidth={1.75} style={{ color: on ? tintOf(icon) : undefined }} />}
            onClick={() => onPick(icon)}
            className={cn(on && 'bg-active ring-1 ring-accent-line')}
          />
        )
      })}
    </div>
  )
}

export function TableSettings({ id, path, table }: { id: string; path: string; table: DataTable }) {
  const platform = useAppInfo((s) => s.platform)
  const set = (patch: Partial<DataTable>, label: string) => setTableSettings(id, patch, label)
  const texts = table.fields.filter((f) => f.type === 'text')
  const pictures = table.fields.filter((f) => f.type === 'asset' && (f.kind ?? 'image') === 'image')
  const [idDraft, setIdDraft] = useState<string | null>(null)
  const [idProblem, setIdProblem] = useState<string | null>(null)
  const [about, setAbout] = useState<string | null>(null)

  return (
    <div className="flex w-80 flex-col gap-2 p-3 [--field-label-width:110px]">
      <InlineText value={table.name} required aria-label="Table name" className="-ml-1 text-md font-semibold" onCommit={(v) => set({ name: v }, `Rename table “${table.name}” to “${v}”`)} />
      <IconGrid value={table.icon} onPick={(icon) => set({ icon }, `Change the icon of ${table.name}`)} />
      <Field label="One row is a" hint="What buttons call one row: “Add weapon”">
        <TextValue value={table.one ?? ''} placeholder={singular(table.name)} maxLength={40} aria-label="One row is called" onCommit={(v) => set({ one: v.trim() || undefined }, `Call one row of ${table.name} “${v.trim() || singular(table.name)}”`)} />
      </Field>
      {texts.length > 1 ? (
        <Field label="Names rows by">
          <Select value={titleField(table)?.key ?? ''} options={texts.map((f) => ({ value: f.key, label: fieldLabel(f) }))} onValueChange={(k) => set({ title: k }, `Name rows of ${table.name} by another field`)} className="w-full" aria-label="Names rows by" />
        </Field>
      ) : null}
      {pictures.length > 1 ? (
        <Field label="Picture">
          <Select value={pictureField(table)?.key ?? ''} options={pictures.map((f) => ({ value: f.key, label: fieldLabel(f) }))} onValueChange={(k) => set({ picture: k }, `Show another picture for rows of ${table.name}`)} className="w-full" aria-label="Picture field" />
        </Field>
      ) : null}
      <Field label="Per space" hint="How many of one share an inventory space (1: each takes its own)">
        <NumberField value={table.stack ?? 99} min={1} max={100000} step={1} precision={0} onCommit={(v) => set({ stack: Math.round(v) }, `${table.name}: ${Math.round(v)} per inventory space`)} aria-label="How many share a space" className="w-full" />
      </Field>
      <Field label="About" alignTop hint="What this table is in your game (Claude reads it too)">
        <Textarea
          value={about ?? table.description ?? ''}
          minRows={1}
          maxRows={4}
          placeholder={`What ${table.name.toLowerCase()} are in this game`}
          aria-label="About this table"
          onChange={(e) => setAbout(e.target.value)}
          onBlur={() => {
            if (about !== null && about !== (table.description ?? '')) set({ description: about.trim() || undefined }, `Describe ${table.name}`)
            setAbout(null)
          }}
          className="w-full"
        />
      </Field>
      <More id="data.table">
        <Field label="In code" hint={`What game code uses: game.data.rows('${id}'). Links and inventories follow; code that names it does not.`}>
          <Input
            mono
            value={idDraft ?? id}
            invalid={!!idProblem}
            aria-label="Table name in code"
            onChange={(e) => (setIdDraft(e.target.value), setIdProblem(null))}
            onBlur={() => {
              if (idDraft !== null && idDraft !== id) {
                const next = renameTableId(id, idDraft)
                if (next) useDataUi.getState().select(`data/${next}.data.json`)
                else setIdProblem('Taken, or not a plain lowercase name.')
              }
              setIdDraft(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            }}
            className="w-full"
          />
        </Field>
        {idProblem ? <p className="text-xs text-danger">{idProblem}</p> : null}
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" icon={CopyPlus} onClick={() => duplicateDataFile(path, table)}>
            Duplicate table
          </Button>
          <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => void bridge.invoke('project:reveal', path)}>
            Show in {fileManagerName(platform)}
          </Button>
        </div>
      </More>
      <div className="flex justify-end border-t border-line pt-2">
        <Button variant="danger" size="sm" icon={Trash2} onClick={() => removeDataFile(path)}>
          Delete table
        </Button>
      </div>
      <p className="sr-only">{oneOf(table)}</p>
    </div>
  )
}
