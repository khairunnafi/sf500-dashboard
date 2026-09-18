import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Shield, FlaskConical,
  CheckCircle2, Plus, Loader2, MoreVertical, Pencil, Trash2, Calendar,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useCurrentUserProfile } from '@/hooks/useCurrentUserProfile'
import { useSelectedDevice } from '@/hooks/useSelectedDevice'
import { useToast } from '@/hooks/use-toast'
import {
  getDeviceWarranty, saveDeviceWarranty, extendDeviceWarranty,
  getCalibrationSchedules, updateCalibrationInterval, markCalibrationDone,
  getCalibrationHistory, upsertCalibrationSchedule, deleteCalibrationSchedule,
  getDeviceSensorInfo,
  type DeviceWarranty, type CalibrationSchedule, type CalibrationHistory,
  type ParsedSensorInfo,
} from '@/lib/supabase'
import { isCalibrationOverdue, isWarrantyExpired } from '@/lib/maintenance-utils'

function fmtDate(dateStr: string) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: '2-digit',
  })
}

function addYears(dateStr: string, years: number): string {
  const d = new Date(dateStr + 'T00:00:00')
  d.setFullYear(d.getFullYear() + years)
  return d.toISOString().split('T')[0]
}

function sensorTypeToLabel(type: string): string {
  // getDeviceSensorInfo already expands types e.g. "EC" → "EC Sensor", "WL" → "Water Level"
  const lower = type.toLowerCase()
  if (lower.endsWith('sensor')) return type          // "EC Sensor" → "EC Sensor"
  if (lower === 'water level') return 'Water Level Sensor'
  if (lower === 'relay') return type
  return `${type} Sensor`
}

function useCountdown(endDate: string | null) {
  const calc = useCallback(() => {
    if (!endDate) return { months: 0, days: 0, hours: 0, expired: true }
    if (isWarrantyExpired(endDate)) return { months: 0, days: 0, hours: 0, expired: true }
    const diff = new Date(endDate + 'T23:59:59').getTime() - Date.now()
    const totalDays = Math.floor(diff / 86400000)
    return {
      months: Math.floor(totalDays / 30),
      days: totalDays % 30,
      hours: Math.floor((diff % 86400000) / 3600000),
      expired: false,
    }
  }, [endDate])

  const [cd, setCd] = useState(calc)
  useEffect(() => {
    setCd(calc())
    const id = setInterval(() => setCd(calc()), 60000)
    return () => clearInterval(id)
  }, [calc])
  return cd
}

function DigitBlock({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <span
        className="text-4xl font-medium text-foreground tabular-nums"
        style={{ fontFamily: "'DM Mono','Roboto Mono',monospace", letterSpacing: '-0.02em' }}
      >
        {String(value).padStart(2, '0')}
      </span>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
    </div>
  )
}

function SepDots() {
  return (
    <div className="flex flex-col gap-1.5 mb-6">
      <div className="w-1 h-1 rounded-full bg-slate-300" />
      <div className="w-1 h-1 rounded-full bg-slate-300" />
    </div>
  )
}

// ── WARRANTY ──────────────────────────────────────────────────────────────────

function WarrantyCard({ device, isPrivileged }: { device: string; isPrivileged: boolean }) {
  const { toast } = useToast()
  const [warranty, setWarranty] = useState<DeviceWarranty | null>(null)
  const [loading, setLoading] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [startInput, setStartInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [extending, setExtending] = useState<number | null>(null)
  const [policyOpen, setPolicyOpen] = useState(false)

  const { months, days, hours, expired } = useCountdown(warranty?.end_date ?? null)

  useEffect(() => {
    getDeviceWarranty(device).then(w => { setWarranty(w); setLoading(false) })
  }, [device])

  const reload = () => getDeviceWarranty(device).then(setWarranty)

  const openDialog = () => {
    setStartInput(warranty?.start_date ?? new Date().toISOString().split('T')[0])
    setDialogOpen(true)
  }

  const handleSave = async () => {
    if (!startInput) return
    setSaving(true)
    const endDate = addYears(startInput, 1)
    const res = await saveDeviceWarranty(device, startInput, endDate)
    setSaving(false)
    if (res.success) {
      toast({ title: 'Warranty saved', description: 'Warranty information has been updated.' })
      reload()
      setDialogOpen(false)
    } else {
      toast({ title: 'Failed to save', variant: 'destructive' })
    }
  }

  const handleExtend = async (m: number) => {
    setExtending(m)
    const res = await extendDeviceWarranty(device, m)
    setExtending(null)
    if (res.success) {
      toast({ title: `Warranty extended by ${m} month${m > 1 ? 's' : ''}`, description: 'New expiry date saved.' })
      reload()
      setDialogOpen(false)
    } else {
      toast({ title: 'Failed to extend', variant: 'destructive' })
    }
  }

  const badgeClass = (base: string) =>
    isPrivileged
      ? `${base} cursor-pointer transition-opacity hover:opacity-75`
      : base

  const statusBadge = warranty
    ? expired
      ? (
        <span
          onClick={isPrivileged ? openDialog : undefined}
          className={badgeClass('px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-600')}
        >
          Expired
        </span>
      )
      : (
        <span
          onClick={isPrivileged ? openDialog : undefined}
          className={badgeClass('inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700')}
        >
          <CheckCircle2 size={10} />Active
        </span>
      )
    : (
      <span
        onClick={isPrivileged ? openDialog : undefined}
        className={badgeClass('px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700')}
      >
        Pending
      </span>
    )

  return (
    <>
      <div className="bg-card rounded-2xl shadow-sm border border-border overflow-hidden">
        <div className="px-5 py-4 flex items-center justify-between border-b border-border">
          <div className="flex items-center gap-2">
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setPolicyOpen(true)}
                    className="text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Shield size={16} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Warranty Policy</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <span className="text-base font-bold text-foreground">Warranty</span>
          </div>
          {!loading && statusBadge}
        </div>

        <div className="p-5">
          {loading ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="animate-spin text-muted-foreground" size={24} />
            </div>
          ) : !warranty ? (
            <div className="text-center py-6">
              <p className="text-sm text-muted-foreground">Warranty has not yet started.</p>
            </div>
          ) : (
            <>
              <div className="flex justify-center items-end gap-3 py-4 mb-5">
                <DigitBlock value={months} label="Months" />
                <SepDots />
                <DigitBlock value={days} label="Days" />
                <SepDots />
                <DigitBlock value={hours} label="Hours" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="text-center">
                  <p className="text-xs font-semibold text-muted-foreground mb-1.5">Start Date</p>
                  <span className="inline-block px-4 py-1.5 rounded-full bg-muted border border-border text-sm font-medium text-foreground">
                    {fmtDate(warranty.start_date)}
                  </span>
                </div>
                <div className="text-center">
                  <p className="text-xs font-semibold text-muted-foreground mb-1.5">End Date</p>
                  <span className="inline-block px-4 py-1.5 rounded-full bg-muted border border-border text-sm font-medium text-foreground">
                    {fmtDate(warranty.end_date)}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-sm rounded-2xl shadow-2xl border-border bg-card" onOpenAutoFocus={e => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Warranty Settings</DialogTitle>
            <DialogDescription>Set the warranty start date or extend coverage.</DialogDescription>
          </DialogHeader>
          <div className="space-y-5 pt-2">
            <div className="space-y-3">
              <p className="text-xs font-semibold text-muted-foreground">Edit Start Date</p>
              <div className="space-y-1.5">
                <div className="relative grid grid-cols-1 w-full overflow-hidden">
                  <Input
                    type="date"
                    value={startInput}
                    onChange={e => setStartInput(e.target.value)}
                    className="w-full min-w-0 appearance-none border-slate-300 pr-9 [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:w-0 [&::-webkit-calendar-picker-indicator]:m-0 [&::-webkit-calendar-picker-indicator]:p-0"
                  />
                  <Calendar size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                </div>
                {startInput && (
                  <p className="text-xs text-muted-foreground">
                    End date will be auto-set to {fmtDate(addYears(startInput, 1))} (1 year)
                  </p>
                )}
              </div>
              <Button
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={handleSave}
                disabled={saving || !startInput}
              >
                {saving && <Loader2 size={14} className="animate-spin mr-2" />}Save Start Date
              </Button>
            </div>

            {warranty && (
              <>
                <div className="border-t border-border" />
                <div className="space-y-3">
                  <p className="text-xs font-semibold text-muted-foreground">Extend Warranty</p>
                  <div className="grid grid-cols-3 gap-2">
                    {([3, 6, 12] as const).map(m => (
                      <Button
                        key={m}
                        variant="outline"
                        className="rounded-full border-slate-300 hover:bg-emerald-600 hover:text-white hover:border-emerald-600 transition-colors"
                        onClick={() => handleExtend(m)}
                        disabled={extending !== null}
                      >
                        {extending === m
                          ? <Loader2 size={13} className="animate-spin" />
                          : `+${m === 12 ? '1 Yr' : `${m} Mo`}`
                        }
                      </Button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={policyOpen} onOpenChange={setPolicyOpen}>
        <DialogContent className="sm:max-w-md rounded-2xl shadow-2xl border-border bg-card" onOpenAutoFocus={e => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Warranty Policy</DialogTitle>
            <DialogDescription>Coverage terms and exclusions for REDtone IOT hardware and sensors.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-1 text-sm text-foreground leading-relaxed">
            <p>REDtone IOT provides a limited warranty covering:</p>
            <div className="border border-slate-300 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <tbody>
                  <tr className="border-b border-slate-300">
                    <td className="border-r border-slate-300 px-4 py-2.5 font-semibold w-28">Hardware</td>
                    <td className="px-4 py-2.5">1 year from the date of purchase.</td>
                  </tr>
                  <tr>
                    <td className="border-r border-slate-300 px-4 py-2.5 font-semibold">Sensors</td>
                    <td className="px-4 py-2.5">6 months from the date of purchase.</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              This warranty covers defects in materials and workmanship under normal use.
              REDtone IOT will repair or replace defective products at its discretion.
            </p>
            <div>
              <p className="font-semibold mb-2">This warranty does not cover:</p>
              <ol className="space-y-1 pl-4 list-decimal">
                <li>Damage from misuse, improper installation, or unauthorized modifications.</li>
                <li>Natural disasters (e.g., floods, lightning, earthquakes).</li>
                <li>Damage by animals, pests, or external environmental factors.</li>
                <li>Theft, loss, vandalism, or normal wear and tear.</li>
                <li>Power surges, improper electrical supply, or water damage beyond design specifications.</li>
              </ol>
            </div>
            <p>
              To claim warranty service, proof of purchase and issue details must be provided.
              REDtone IOT is not liable for any indirect or consequential damages.
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ── CALIBRATION ───────────────────────────────────────────────────────────────

function CalibrationCard({
  device,
  isPrivileged,
  currentUserName,
  currentUserId,
}: {
  device: string
  isPrivileged: boolean
  currentUserName: string
  currentUserId: string
}) {
  const { toast } = useToast()
  const [schedules, setSchedules] = useState<CalibrationSchedule[]>([])
  const [history, setHistory] = useState<CalibrationHistory[]>([])
  const [loading, setLoading] = useState(true)
  const [marking, setMarking] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [deviceSensors, setDeviceSensors] = useState<ParsedSensorInfo[]>([])
  const [selectedSensorId, setSelectedSensorId] = useState('')
  const [intervalWeeks, setIntervalWeeks] = useState('4')
  const [maintenanceType, setMaintenanceType] = useState<'clean' | 'calibrate' | ''>('')
  const [firstDue, setFirstDue] = useState('')
  const [addSaving, setAddSaving] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<CalibrationSchedule | null>(null)
  const [editIntervalWeeks, setEditIntervalWeeks] = useState('4')
  const [editMaintenanceType, setEditMaintenanceType] = useState<'clean' | 'calibrate' | ''>('')
  const [editSaving, setEditSaving] = useState(false)

  const reload = useCallback(async () => {
    const [s, h] = await Promise.all([
      getCalibrationSchedules(device),
      getCalibrationHistory(device),
    ])
    setSchedules(s)
    setHistory(h)
    setLoading(false)
  }, [device])

  useEffect(() => { reload() }, [reload])

  // Load device sensors when add dialog opens
  useEffect(() => {
    if (!addOpen) return
    getDeviceSensorInfo(device).then(sensors => {
      setDeviceSensors(sensors ?? [])
      setSelectedSensorId('')
      setIntervalWeeks('4')
      setMaintenanceType('')
      setFirstDue('')
    })
  }, [addOpen, device])

  const availableSensors = deviceSensors.filter(ds => {
    const existing = schedules.filter(sc => sc.sensor_id === ds.sensor_id).map(sc => sc.maintenance_type)
    return !existing.includes('clean') || !existing.includes('calibrate')
  })

  const openEdit = (schedule: CalibrationSchedule) => {
    setEditTarget(schedule)
    setEditIntervalWeeks(String(schedule.interval_weeks))
    setEditMaintenanceType(schedule.maintenance_type ?? '')
    setEditOpen(true)
  }

  const handleEditSave = async () => {
    if (!editTarget || !editMaintenanceType) return
    setEditSaving(true)
    const weeks = parseInt(editIntervalWeeks)
    const res = await updateCalibrationInterval(editTarget.id, weeks, editMaintenanceType)
    setEditSaving(false)
    if (res.success) {
      toast({ title: 'Interval updated', description: 'Maintenance schedule has been updated.' })
      setEditOpen(false)
      reload()
    } else {
      toast({ title: 'Failed to update interval', variant: 'destructive' })
    }
  }

  const handleMarkDone = async (schedule: CalibrationSchedule) => {
    setMarking(schedule.sensor_id)
    const res = await markCalibrationDone(schedule, currentUserName, currentUserId)
    setMarking(null)
    if (res.success) {
      toast({ title: `${schedule.sensor_label} marked as done`, description: 'Next service date has been reset.' })
      reload()
    } else {
      toast({ title: 'Failed to mark as done', variant: 'destructive' })
    }
  }

  const handleAddSensor = async () => {
    if (!selectedSensorId || !firstDue || !maintenanceType) return
    const sensor = availableSensors.find(s => s.sensor_id === selectedSensorId)
    if (!sensor) return
    setAddSaving(true)
    const res = await upsertCalibrationSchedule({
      device,
      sensor_id: sensor.sensor_id,
      sensor_label: sensorTypeToLabel(sensor.type),
      maintenance_type: maintenanceType,
      interval_weeks: parseInt(intervalWeeks),
      next_due_date: firstDue,
    })
    setAddSaving(false)
    if (res.success) {
      toast({ title: `${sensorTypeToLabel(sensor.type)} added`, description: 'Added to maintenance schedule.' })
      setAddOpen(false)
      reload()
    } else {
      toast({ title: 'Failed to add sensor', variant: 'destructive' })
    }
  }

  const handleDeleteSensor = async (schedule: CalibrationSchedule) => {
    setDeleting(schedule.sensor_id)
    const res = await deleteCalibrationSchedule(schedule.id)
    setDeleting(null)
    if (res.success) {
      toast({ title: `${schedule.sensor_label} removed`, description: 'Removed from maintenance schedule.' })
      reload()
    } else {
      toast({ title: 'Failed to remove sensor', variant: 'destructive' })
    }
  }

  const isOverdue = (s: CalibrationSchedule) => isCalibrationOverdue(s.next_due_date)

  return (
    <>
      <div className="bg-card rounded-2xl shadow-sm border border-border overflow-hidden">
        <div className="px-5 py-4 flex items-center justify-between border-b border-border">
          <div className="flex items-center gap-2">
            <FlaskConical size={16} className="text-muted-foreground" />
            <span className="text-base font-bold text-foreground">Sensor Maintenance</span>
          </div>
          {isPrivileged && (
            <Button
              size="sm"
              className="h-7 w-7 rounded-full p-0 bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={() => setAddOpen(true)}
            >
              <Plus size={14} />
            </Button>
          )}
        </div>

        <div className="p-5 space-y-5">
          {loading ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="animate-spin text-muted-foreground" size={24} />
            </div>
          ) : schedules.length === 0 ? (
            <div className="text-center py-6">
              <p className="text-sm text-muted-foreground">No calibration schedules yet.</p>
            </div>
          ) : (
            <div className="rounded-xl border border-border overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs" style={{ minWidth: 320 }}>
                  <thead className="bg-muted/50 border-b border-border">
                    <tr>
                      <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Sensor</th>
                      <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Type</th>
                      <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Status</th>
                      <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Due Date</th>
                      <th className="px-4 py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {schedules.map(s => (
                      <tr key={s.id} className="border-b border-border last:border-0 hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3 font-medium text-foreground">{s.sensor_label}</td>
                        <td className="px-4 py-3 text-muted-foreground capitalize">{s.maintenance_type ?? '—'}</td>
                        <td className="px-4 py-3">
                          {isOverdue(s)
                            ? <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-600">Overdue</span>
                            : <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700">Scheduled</span>
                          }
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{fmtDate(s.next_due_date)}</td>
                        <td className="px-2 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              size="sm"
                              className="h-7 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white gap-1 px-2 sm:px-3 text-xs"
                              onClick={() => handleMarkDone(s)}
                              disabled={marking === s.sensor_id}
                            >
                              {marking === s.sensor_id
                                ? <Loader2 size={11} className="animate-spin" />
                                : <CheckCircle2 size={11} />
                              }
                              <span className="hidden sm:inline">Done</span>
                            </Button>
                            {isPrivileged && (
                              <DropdownMenu modal={false}>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 w-7 p-0 text-muted-foreground"
                                    disabled={deleting === s.sensor_id}
                                  >
                                    {deleting === s.sensor_id
                                      ? <Loader2 size={13} className="animate-spin" />
                                      : <MoreVertical size={13} />
                                    }
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem onSelect={() => openEdit(s)}>
                                    <Pencil size={13} className="mr-2" />Edit
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onSelect={() => handleDeleteSensor(s)}
                                    className="text-red-600 focus:text-red-600"
                                  >
                                    <Trash2 size={13} className="mr-2" />Delete
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {history.length > 0 && (
            <div>
              <p className="text-sm font-semibold text-foreground mb-3">History</p>
              <div className="rounded-xl border border-border overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs" style={{ minWidth: 520 }}>
                    <thead className="bg-muted/50 border-b border-border">
                      <tr>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Sensor</th>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Type</th>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Due Date</th>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Done Date</th>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Done By</th>
                        <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map(h => {
                        const matchedSchedule = schedules.find(s => s.sensor_id === h.sensor_id)
                        return (
                          <tr key={h.id} className="border-b border-border last:border-0 hover:bg-muted/30 transition-colors">
                            <td className="px-4 py-3 text-foreground">{h.sensor_label}</td>
                            <td className="px-4 py-3 text-muted-foreground capitalize">{matchedSchedule?.maintenance_type ?? '—'}</td>
                            <td className="px-4 py-3 text-muted-foreground">{fmtDate(h.due_date)}</td>
                            <td className="px-4 py-3 text-foreground">{fmtDate(h.done_date)}</td>
                            <td className="px-4 py-3 text-foreground">{h.done_by}</td>
                            <td className="px-4 py-3">
                              {h.status === 'on_time'
                                ? <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700">On Time</span>
                                : <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-600">Late</span>
                              }
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-sm rounded-2xl shadow-2xl border-border bg-card" onOpenAutoFocus={e => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Edit Calibration — {editTarget?.sensor_label}</DialogTitle>
            <DialogDescription>Change the maintenance type or how often it repeats.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={editMaintenanceType} onValueChange={v => setEditMaintenanceType(v as 'clean' | 'calibrate')}>
                <SelectTrigger className="border-slate-300 bg-white">
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="clean">Clean</SelectItem>
                  <SelectItem value="calibrate">Calibrate</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Interval</Label>
              <Select value={editIntervalWeeks} onValueChange={setEditIntervalWeeks}>
                <SelectTrigger className="border-slate-300 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2">2 Weeks</SelectItem>
                  <SelectItem value="4">4 Weeks</SelectItem>
                  <SelectItem value="8">8 Weeks</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex gap-2 pt-1">
              <Button
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={handleEditSave}
                disabled={editSaving || !editMaintenanceType}
              >
                {editSaving && <Loader2 size={14} className="animate-spin mr-2" />}Save
              </Button>
              <Button
                variant="outline"
                className="flex-1 border-slate-300 bg-white"
                onClick={() => setEditOpen(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-sm rounded-2xl shadow-2xl border-border bg-card" onOpenAutoFocus={e => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Add Sensor to Maintain</DialogTitle>
            <DialogDescription>Schedule a recurring clean or calibration for a sensor.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label>Sensor</Label>
              {availableSensors.length === 0 ? (
                <p className="text-sm text-muted-foreground italic py-1">
                  All sensors for this device are already scheduled.
                </p>
              ) : (
                <Select value={selectedSensorId} onValueChange={setSelectedSensorId}>
                  <SelectTrigger className="border-slate-300 bg-white">
                    <SelectValue placeholder="Select a sensor" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableSensors.map(s => (
                      <SelectItem key={s.sensor_id} value={s.sensor_id}>
                        {sensorTypeToLabel(s.type)} ({s.sensor_id})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={maintenanceType} onValueChange={v => setMaintenanceType(v as 'clean' | 'calibrate')}>
                <SelectTrigger className="border-slate-300 bg-white">
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="clean">Clean</SelectItem>
                  <SelectItem value="calibrate">Calibrate</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Interval</Label>
              <Select value={intervalWeeks} onValueChange={setIntervalWeeks}>
                <SelectTrigger className="border-slate-300 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2">2 Weeks</SelectItem>
                  <SelectItem value="4">4 Weeks</SelectItem>
                  <SelectItem value="8">8 Weeks</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>First Due Date</Label>
              <div className="relative grid grid-cols-1 w-full overflow-hidden">
                <Input
                  type="date"
                  value={firstDue}
                  onChange={e => setFirstDue(e.target.value)}
                  className="w-full min-w-0 appearance-none border-slate-300 pr-9 [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:w-0 [&::-webkit-calendar-picker-indicator]:m-0 [&::-webkit-calendar-picker-indicator]:p-0"
                />
                <Calendar size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <Button
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={handleAddSensor}
                disabled={addSaving || !selectedSensorId || !maintenanceType || !firstDue || availableSensors.length === 0}
              >
                {addSaving && <Loader2 size={14} className="animate-spin mr-2" />}Add
              </Button>
              <Button
                variant="outline"
                className="flex-1 border-slate-300 bg-white"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ── PAGE ──────────────────────────────────────────────────────────────────────

export default function Maintenance() {
  const navigate = useNavigate()
  const { data: profile } = useCurrentUserProfile()
  const device = useSelectedDevice()

  const isPrivileged = profile?.role === 'admin' || profile?.role === 'technical'
  const currentUserName = profile?.full_name ?? profile?.name ?? 'Unknown'
  const currentUserId = profile?.id ?? ''

  if (!device) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-100 to-slate-200 flex items-center justify-center p-4">
        <p className="text-sm text-muted-foreground">No device selected. Please go back to the dashboard and select a device.</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 to-slate-200 p-4 sm:p-6" style={{ fontFamily: 'Inter, sans-serif' }}>
      <div className="max-w-xl mx-auto">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="text-sm text-foreground hover:text-primary transition-colors underline-offset-4 hover:underline inline-flex items-center gap-2 mb-5"
        >
          ← Back
        </button>

        <div className="text-center mb-7">
          <h1 className="text-4xl font-bold text-foreground">Maintenance</h1>
        </div>

        <div className="space-y-4">
          <WarrantyCard device={device} isPrivileged={isPrivileged} />
          <CalibrationCard
            device={device}
            isPrivileged={isPrivileged}
            currentUserName={currentUserName}
            currentUserId={currentUserId}
          />
        </div>
      </div>
    </div>
  )
}
