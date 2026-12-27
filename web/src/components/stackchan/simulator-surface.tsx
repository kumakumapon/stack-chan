import { Camera, Download, FileUp, RotateCw, Trash2 } from 'lucide-react'
import { useRef, type RefObject, type ReactNode } from 'react'

import { useI18n } from '@/app/i18n-provider'
import { LogConsole, type LogEntry } from '@/components/stackchan/log-console'
import { OperationStatus } from '@/components/stackchan/operation-status'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { type OperationState } from '@/features/operations/operation-state'
import {
  type DeviceProfile,
  type DeviceProfileId,
  type ImuOrientation,
  type PerformanceBridgeCommandOptions,
  type PerformanceBridgeStatus,
  type PerformanceMode,
} from '@/features/simulator/use-simulator-engine'
import {
  type CameraStatus,
  type InstalledMod,
  type SimulatorModResult,
} from '@/services/simulator/simulator-engine.mjs'
import { cn } from '@/lib/utils'
import { listDeviceProfiles } from '../../../simulator/device-profile.mjs'

const sampleModUrl = new URL('../../../simulator/samples/stackchan-sample-mod.xsa', import.meta.url).href

const IMU_ORIENTATIONS: { name: ImuOrientation; label: string }[] = [
  { name: 'upright', label: '直立' },
  { name: 'fallenForward', label: '前に転倒' },
  { name: 'fallenBackward', label: '後ろに転倒' },
  { name: 'fallenLeft', label: '左に転倒' },
  { name: 'fallenRight', label: '右に転倒' },
  { name: 'upsideDown', label: '逆さま' },
]

// Mirrors firmware/host/modules/reaction/reaction-types.ts REACTION_NAMES and
// firmware/host/modules/performance/performance-types.ts PERFORMANCE_NAMES.
// The simulator has no build-time dependency on the firmware package, so this
// list is kept in sync by hand; an unknown name is simply rejected by
// performance-command.ts on the firmware side and traced, never sent to a
// servo, so drift here fails safe.
const REACTION_NAMES = [
  'yes',
  'no',
  'greeting',
  'thinking',
  'delighted',
  'sleepy-yawn',
  'success',
  'failure',
  'surprised',
  'curious',
  'shy',
  'laugh',
  'wink',
  'love',
  'proud',
  'worried',
  'apologize',
  'relieved',
  'listening',
  'look-around',
  'stretch',
  'doze',
  'wake-up',
  'goodbye',
  'head-hello',
  'nose-boop',
  'tickled',
  'head-cuddle',
  'look-touch-left',
  'look-touch-right',
  'happy-sparkle',
  'bashful',
  'look-up',
  'look-down',
] as const
const PERFORMANCE_NAMES = [
  'greeting',
  'happy-dance',
  'cheer',
  'sing-twinkle',
  'morning-stretch',
  'curiosity-tour',
  'celebrate',
  'shy-hello',
  'thinking-hard',
  'sleepy-bedtime',
  'thank-you',
  'goodbye',
] as const

const HEAD_TOUCH_POSITIONS: { position: number; label: string }[] = [
  { position: -100, label: '左端' },
  { position: -50, label: '左' },
  { position: 0, label: '中央' },
  { position: 50, label: '右' },
  { position: 100, label: '右端' },
]

export type SimulatorSurfaceController = {
  viewportRef: RefObject<HTMLCanvasElement | null>
  screenRef: RefObject<HTMLCanvasElement | null>
  operation: OperationState
  modState: {
    result: SimulatorModResult
    installedMod?: InstalledMod | null
  }
  cameraStatus: CameraStatus
  cameraFacingMode: 'user' | 'environment' | undefined
  logs: LogEntry[]
  clearLogs: () => void
  deviceProfile: DeviceProfile
  setDeviceProfile: (id: DeviceProfileId) => void
  performanceMode: PerformanceMode
  setPerformanceMode: (mode: PerformanceMode) => void
  installMod: (file: File) => Promise<void>
  restart: () => Promise<void>
  clearMod: () => Promise<void>
  connectCamera: (options?: { facingMode?: 'user' | 'environment' }) => Promise<void>
  pushButton: (name: 'a' | 'b' | 'c') => void
  headSwipe: (direction: 'forward' | 'backward') => void
  headTouch: (action: 'tap' | 'double-tap' | 'hold') => void
  setHeadTouchPosition: (position: number) => void
  releaseHeadTouch: () => void
  setImuOrientation: (orientation: ImuOrientation) => void
  shakeImu: () => void
  setImuAccelerometer: (vector: { x: number; y: number; z: number }) => void
  performanceStatus: PerformanceBridgeStatus
  playReaction: (name: string, options?: PerformanceBridgeCommandOptions) => void
  cancelReaction: () => void
  playPerformance: (name: string, options?: PerformanceBridgeCommandOptions) => void
  cancelPerformance: () => void
  resetViewportCamera: () => void
  viewportControlsLocked: boolean
  setViewportControlsLocked: (locked: boolean) => void
}

function formatByteSize(bytes?: number) {
  if (bytes === undefined) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function describeMod(result: SimulatorModResult, installedMod?: InstalledMod | null) {
  const name = result.name ?? installedMod?.name
  const size = result.size ?? installedMod?.size
  const identity = name ? `${name} · ${formatByteSize(size)}` : ''
  switch (result.status) {
    case 'empty':
      return 'MODなし'
    case 'restarting':
      return `${identity ? `${identity} · ` : ''}再起動中`
    case 'prepared':
      return `${identity} · 起動準備済み`
    case 'installed':
      return `${identity} · 適用済み`
    case 'unsupported':
    case 'saved':
      return `${identity} · ${installedMod?.storage === 'memory' ? 'セッション保存' : '保存済み'}`
    case 'error':
      return `MODエラー · ${result.error ?? '不明なエラー'}`
  }
  const unhandledStatus: never = result.status
  return unhandledStatus
}

export function SimulatorViewport({
  viewportRef,
  screenRef,
  className,
}: Pick<SimulatorSurfaceController, 'viewportRef' | 'screenRef'> & { className?: string }) {
  const { t } = useI18n()
  return (
    <section
      className={cn('relative min-h-[26rem] overflow-hidden rounded-xl border bg-simulator-stage shadow-sm', className)}
      aria-label={t('ｽﾀｯｸﾁｬﾝ3Dシミュレーター')}
    >
      <canvas
        ref={viewportRef}
        className="absolute inset-0 size-full touch-none"
        aria-label={t('ｽﾀｯｸﾁｬﾝ3Dシミュレーター')}
      />
      <canvas ref={screenRef} className="hidden" width="320" height="240" aria-hidden="true" />
    </section>
  )
}

export function ModRuntimeControl({ controller }: { controller: SimulatorSurfaceController }) {
  const { t } = useI18n()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const modBusy = controller.modState.result.status === 'restarting'

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle>MOD</CardTitle>
            <CardDescription className="mt-1">
              {t('XSアーカイブを保存してシミュレーターで実行します。')}
            </CardDescription>
          </div>
          <Badge variant={controller.modState.result.status === 'error' ? 'destructive' : 'secondary'}>
            {controller.modState.result.status}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        <input
          ref={fileInputRef}
          className="sr-only"
          type="file"
          aria-label={t('MODを追加')}
          accept=".xsa,application/octet-stream"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            if (file) void controller.installMod(file)
            event.currentTarget.value = ''
          }}
        />
        <Button onClick={() => fileInputRef.current?.click()} disabled={modBusy}>
          <FileUp data-icon="inline-start" />
          {t('MODを追加')}
        </Button>
        <p className="min-h-5 text-sm text-muted-foreground" role="status">
          {t(describeMod(controller.modState.result, controller.modState.installedMod))}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => void controller.restart()} disabled={modBusy}>
            <RotateCw data-icon="inline-start" />
            {t('再起動')}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger render={<Button variant="destructive" disabled={modBusy} />}>
              <Trash2 data-icon="inline-start" />
              {t('削除')}
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogMedia>
                  <Trash2 />
                </AlertDialogMedia>
                <AlertDialogTitle>{t('保存したMODを削除しますか？')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t('シミュレーターの保存領域からXSアーカイブを削除します。')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('キャンセル')}</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => void controller.clearMod()}>
                  {t('削除')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
        <Button variant="link" render={<a href={sampleModUrl} download="stackchan-sample-mod.xsa" />}>
          <Download data-icon="inline-start" />
          {t('サンプルMODをダウンロード')}
        </Button>
      </CardContent>
    </Card>
  )
}

export function DeviceProfileCard({ controller }: { controller: SimulatorSurfaceController }) {
  const { t } = useI18n()
  const profiles = listDeviceProfiles() as DeviceProfile[]

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('デバイスプロファイル')}</CardTitle>
        <CardDescription>
          {t('接続先の実機構成に合わせて、シミュレーターが提供する入力デバイスを切り替えます。')}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <Select
          value={controller.deviceProfile.id}
          onValueChange={(value) => value && controller.setDeviceProfile(value as DeviceProfileId)}
        >
          <SelectTrigger className="w-full" aria-label={t('デバイスプロファイル')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {profiles.map((profile) => (
              <SelectItem key={profile.id} value={profile.id}>
                <span translate="no">{profile.label}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground" role="status" translate="no">
          {controller.deviceProfile.description}
        </p>
      </CardContent>
    </Card>
  )
}

export function VirtualButtonCard({ controller }: { controller: SimulatorSurfaceController }) {
  const { t } = useI18n()

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('互換仮想ボタン (A/B/C)')}</CardTitle>
        <CardDescription>
          {t(
            'CoreS3には物理的なA・B・Cボタンは存在しません。旧M5Stack機種向けや、ボタン操作に対応したMODの検証用に残しています。'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-3 gap-2">
        {(['a', 'b', 'c'] as const).map((name) => (
          <Button key={name} variant="outline" onClick={() => controller.pushButton(name)}>
            {name.toUpperCase()}
          </Button>
        ))}
      </CardContent>
    </Card>
  )
}

export function HeadTouchCard({ controller }: { controller: SimulatorSurfaceController }) {
  const { t } = useI18n()

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('ヘッドタッチパネル')}</CardTitle>
        <CardDescription>
          {t('タップ・連続タップ・長押しで遊べます。前方と後方のスワイプを続けるとなでる操作になります。')}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="grid grid-cols-3 gap-2">
          <Button variant="outline" onClick={() => controller.headTouch('tap')}>
            {t('頭をタップ')}
          </Button>
          <Button variant="outline" onClick={() => controller.headTouch('double-tap')}>
            {t('連続タップ')}
          </Button>
          <Button variant="outline" onClick={() => controller.headTouch('hold')}>
            {t('頭を長押し')}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => controller.headSwipe('forward')}>
            {t('前方スワイプ')}
          </Button>
          <Button variant="outline" onClick={() => controller.headSwipe('backward')}>
            {t('後方スワイプ')}
          </Button>
        </div>
        <div className="grid gap-1.5" role="group" aria-label={t('タッチ位置')}>
          <div className="grid grid-cols-5 gap-1">
            {HEAD_TOUCH_POSITIONS.map(({ position, label }) => (
              <Button
                key={position}
                variant="outline"
                size="sm"
                onClick={() => controller.setHeadTouchPosition(position)}
              >
                {t(label)}
              </Button>
            ))}
          </div>
          <Button variant="ghost" onClick={() => controller.releaseHeadTouch()}>
            {t('タッチを離す')}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function ImuCard({ controller }: { controller: SimulatorSurfaceController }) {
  const { t } = useI18n()

  return (
    <Card>
      <CardHeader>
        <CardTitle>IMU</CardTitle>
        <CardDescription>{t('姿勢センサーの向きを設定し、シェイク動作を模擬します。')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <div className="grid grid-cols-3 gap-2">
          {IMU_ORIENTATIONS.map(({ name, label }) => (
            <Button key={name} variant="outline" onClick={() => controller.setImuOrientation(name)}>
              {t(label)}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => controller.setImuAccelerometer({ x: 0.4, y: 0.9165, z: 0 })}>
            {t('左に抱っこ')}
          </Button>
          <Button variant="outline" onClick={() => controller.setImuAccelerometer({ x: -0.4, y: 0.9165, z: 0 })}>
            {t('右に抱っこ')}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">{t('左右にゆっくり揺らすと眠ります。直立で机に戻します。')}</p>
        <Button variant="outline" onClick={() => controller.shakeImu()}>
          {t('シェイク')}
        </Button>
      </CardContent>
    </Card>
  )
}

export function ReactionPerformanceCard({ controller }: { controller: SimulatorSurfaceController }) {
  const { t } = useI18n()
  const { reaction, performance } = controller.performanceStatus

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('リアクション / パフォーマンス')}</CardTitle>
        <CardDescription>
          {t('名前を指定してリアクションやパフォーマンスを再生し、いつでもキャンセルできます。')}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="grid gap-1.5">
          <p className="text-sm font-medium">{t('リアクション')}</p>
          <div className="grid grid-cols-2 gap-2">
            {REACTION_NAMES.map((name) => (
              <Button key={name} variant="outline" size="sm" onClick={() => controller.playReaction(name)}>
                <span translate="no">{name}</span>
              </Button>
            ))}
          </div>
          <Button variant="ghost" onClick={() => controller.cancelReaction()}>
            {t('リアクションをキャンセル')}
          </Button>
        </div>
        <div className="grid gap-1.5">
          <p className="text-sm font-medium">{t('パフォーマンス')}</p>
          <div className="grid grid-cols-2 gap-2">
            {PERFORMANCE_NAMES.map((name) => (
              <Button key={name} variant="outline" size="sm" onClick={() => controller.playPerformance(name)}>
                <span translate="no">{name}</span>
              </Button>
            ))}
          </div>
          <Button variant="ghost" onClick={() => controller.cancelPerformance()}>
            {t('パフォーマンスをキャンセル')}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground" role="status">
          {t('再生中: リアクション={reaction} パフォーマンス={performance}', {
            reaction: reaction.active ?? t('なし'),
            performance: performance.active ?? t('なし'),
          })}
        </p>
      </CardContent>
    </Card>
  )
}

export function CameraCard({ controller }: { controller: SimulatorSurfaceController }) {
  const { t } = useI18n()
  const cameraBusy = controller.cameraStatus.status === 'pending'
  const cameraLabel = {
    idle: '未接続',
    pending: '接続中',
    connected: '接続済み',
    fallback: '利用できません · 合成映像',
    error: `接続失敗 · 合成映像`,
  }[controller.cameraStatus.status]

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('カメラ')}</CardTitle>
        <CardDescription role="status">{t(cameraLabel)}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button
          className="w-full"
          variant="outline"
          onClick={() => void controller.connectCamera()}
          disabled={cameraBusy}
        >
          <Camera data-icon="inline-start" />
          {t('カメラを接続')}
        </Button>
      </CardContent>
    </Card>
  )
}

export function SimulatorLogPanel({
  controller,
  className,
  viewportClassName,
}: {
  controller: SimulatorSurfaceController
  className?: string
  viewportClassName?: string
}) {
  const { t } = useI18n()
  return (
    <LogConsole
      entries={controller.logs}
      onClear={controller.clearLogs}
      title={t('ファームウェアログ')}
      className={className}
      viewportClassName={viewportClassName}
    />
  )
}

function SimulatorToolbar({
  controller,
  conversationPanel,
}: {
  controller: SimulatorSurfaceController
  conversationPanel?: ReactNode
}) {
  const { t } = useI18n()
  const { inputs } = controller.deviceProfile

  return (
    <aside className="grid content-start gap-4" aria-label={t('シミュレーター操作')}>
      {conversationPanel}
      <DeviceProfileCard controller={controller} />

      <ModRuntimeControl controller={controller} />

      {inputs.virtualButtons && <VirtualButtonCard controller={controller} />}

      {inputs.headTouch && <HeadTouchCard controller={controller} />}

      {inputs.imu && <ImuCard controller={controller} />}

      <ReactionPerformanceCard controller={controller} />

      <CameraCard controller={controller} />
    </aside>
  )
}

export function SimulatorSurface({
  controller,
  embedded = false,
  conversationPanel,
}: {
  controller: SimulatorSurfaceController
  embedded?: boolean
  conversationPanel?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <div
      className={cn(
        'grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]',
        embedded ? 'h-full min-h-0 overflow-auto pr-1' : 'page-container'
      )}
    >
      <div className="grid min-w-0 content-start gap-4">
        <SimulatorViewport
          viewportRef={controller.viewportRef}
          screenRef={controller.screenRef}
          className={embedded ? 'min-h-[28rem]' : undefined}
        />
        <OperationStatus
          state={controller.operation}
          labels={{
            pending: t('シミュレーターを準備しています'),
            success: t('シミュレーターを実行中'),
            error: t('シミュレーターを起動できませんでした'),
          }}
        />
        <LogConsole
          entries={controller.logs}
          onClear={controller.clearLogs}
          title={t('ファームウェアログ')}
          viewportClassName={embedded ? 'h-36' : undefined}
        />
      </div>

      <SimulatorToolbar controller={controller} conversationPanel={conversationPanel} />
    </div>
  )
}
