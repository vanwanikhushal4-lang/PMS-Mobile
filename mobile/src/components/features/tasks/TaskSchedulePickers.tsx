import { useState } from 'react';
import { I18nManager, Keyboard, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { clockLabel, scheduleLabel, taskDay, todayTaskDay, type PickerTime } from '../../../domain/projects/project-schedule';
import { createThemedStyles, usePalette } from '../../../theme/theme';
import { Phase, TextAction } from '../../reusable/Access';
import { Action, Icon, useTypography } from '../../reusable/Primitives';

type PickerFieldProps = {
  label: string; testID: string; expanded: boolean; disabled?: boolean; toggle: () => void;
};

const dayMs = 86_400_000;
const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });
const shortWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const narrowWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'narrow', timeZone: 'UTC' });
const hours = Array.from({ length: 12 }, (_, index) => index + 1);
const minutes = Array.from({ length: 60 }, (_, index) => index);

export function TaskDatePicker({ value, near, min, onSelect, ...field }: PickerFieldProps & {
  value: string; near?: string; min?: string; onSelect: (value: string) => void;
}) {
  const day = taskDay(value);
  return <>
    <PickerButton {...field} value={day === null ? 'Choose a date' : scheduleLabel(day, true)} />
    {field.expanded ? <Calendar value={value} near={near} min={min} testID={field.testID} onSelect={onSelect} /> : null}
  </>;
}

export function TaskTimePicker({ value, onSelect, cancel, ...field }: PickerFieldProps & {
  value: PickerTime | null; onSelect: (value: PickerTime) => void; cancel: () => void;
}) {
  return <>
    <PickerButton {...field} value={value ? clockLabel(value) : 'Choose a time'} />
    {field.expanded ? <TimeOptions value={value} testID={field.testID} onSelect={onSelect} cancel={cancel} /> : null}
  </>;
}

function PickerButton({ label, testID, expanded, disabled, toggle, value }: PickerFieldProps & { value: string }) {
  const styles = useStyles();
  const type = useTypography();
  const color = usePalette();
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityValue={{ text: value }}
      accessibilityState={{ expanded, disabled }} disabled={disabled} testID={testID} onPress={() => {
        Keyboard.dismiss();
        toggle();
      }} style={({ pressed }) => [styles.trigger, expanded && styles.open, pressed && styles.pressed]}>
      <Text style={[type.body, styles.pickerValue]}>{value}</Text>
      <View style={expanded ? styles.indicatorOpen : styles.indicator}><Icon name="arrow" size={15} tint={color.blue} /></View>
    </Pressable>
  </View>;
}

function Calendar({ value, near, min, testID, onSelect }: {
  value: string; near?: string; min?: string; testID: string; onSelect: (value: string) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const color = usePalette();
  const { width, fontScale } = useWindowDimensions();
  const selected = taskDay(value);
  const today = todayTaskDay();
  const minDay = min ? taskDay(min) : null;
  const [month, setMonth] = useState(() => {
    const reference = selected ?? taskDay(near ?? '');
    const initialDay = minDay !== null && reference !== null && reference < minDay ? minDay : reference;
    const date = initialDay === null ? new Date(today * dayMs) : new Date(initialDay * dayMs);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  });
  const first = new Date(month);
  const year = first.getUTCFullYear();
  const monthIndex = first.getUTCMonth();
  const offset = first.getUTCDay();
  const length = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const rows = Math.ceil((offset + length) / 7);
  const minDate = minDay === null ? null : new Date(minDay * dayMs);
  const atMinMonth = minDate !== null
    && (year < minDate.getUTCFullYear() || (year === minDate.getUTCFullYear() && monthIndex <= minDate.getUTCMonth()));
  const weekdayFormat = width < 390 || fontScale > 1.25 ? narrowWeekday : shortWeekday;
  function move(delta: number) {
    if (delta < 0 && atMinMonth) return;
    const next = new Date(Date.UTC(year, monthIndex + delta, 1));
    if (next.getUTCFullYear() >= 1000 && next.getUTCFullYear() <= 9999) setMonth(next.valueOf());
  }
  return <Phase shift={10}><View style={styles.panel}>
    <View style={styles.monthBar}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous month" accessibilityState={{ disabled: atMinMonth }}
        disabled={atMinMonth} testID={testID + '-previous-month'} onPress={() => move(-1)}
        style={({ pressed }) => [styles.monthButton, atMinMonth && styles.disabledNav, pressed && !atMinMonth && styles.pressed]}>
        <Icon name={I18nManager.isRTL ? 'arrow' : 'back'} tint={atMinMonth ? color.subtle : color.blue} />
      </Pressable>
      <Text style={[styles.label, styles.month]} accessibilityLiveRegion="polite">{monthLabel.format(first)}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Next month" testID={testID + '-next-month'}
        onPress={() => move(1)} style={({ pressed }) => [styles.monthButton, pressed && styles.pressed]}>
        <Icon name={I18nManager.isRTL ? 'back' : 'arrow'} tint={color.blue} />
      </Pressable>
    </View>
    <View style={styles.week} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: 7 }, (_, index) => (
        <Text key={index} maxFontSizeMultiplier={1.6} style={[type.caption, styles.weekday]}>
          {weekdayFormat.format(Date.UTC(2023, 0, index + 1))}
        </Text>
      ))}
    </View>
    <Phase key={month} shift={8}>
      <View>
        {Array.from({ length: rows }, (_, week) => <View key={week} style={styles.week}>
          {Array.from({ length: 7 }, (_, column) => {
            const date = week * 7 + column - offset + 1;
            if (date < 1 || date > length) return <View key={column} style={styles.day} />;
            const instant = Date.UTC(year, monthIndex, date);
            const dayNumber = instant / dayMs;
            const iso = new Date(instant).toISOString().slice(0, 10);
            const active = dayNumber === selected;
            const isToday = dayNumber === today;
            const disabled = minDay !== null && dayNumber < minDay;
            return <Pressable key={column} accessibilityRole="button"
              accessibilityLabel={`${longDate.format(instant)}${isToday ? ', Today' : ''}`}
              accessibilityState={{ selected: active, disabled }} disabled={disabled}
              testID={testID + '-' + iso} onPress={disabled ? undefined : () => onSelect(iso)}
              style={({ pressed }) => [
                styles.day,
                isToday && styles.today,
                active && styles.chosen,
                disabled && styles.disabledDay,
                pressed && !disabled && styles.pressed,
              ]}>
              <Text maxFontSizeMultiplier={1.6}
                style={disabled ? styles.disabledText : active || isToday ? styles.selectedText : type.body}>
                {date}
              </Text>
            </Pressable>;
          })}
        </View>)}
      </View>
    </Phase>
  </View></Phase>;
}

function TimeOptions({ value, testID, onSelect, cancel }: {
  value: PickerTime | null; testID: string; onSelect: (value: PickerTime) => void; cancel: () => void;
}) {
  const styles = useStyles();
  const [time, setTime] = useState<PickerTime>(value ?? { hour: 9, minute: 0, period: 'AM' });
  return <Phase shift={10}><View style={styles.panel}>
    <Text accessibilityLiveRegion="polite" style={styles.time} testID={testID + '-preview'}>{clockLabel(time)}</Text>
    <View style={styles.columns}>
      <TimeColumn label="Hour" options={hours} value={time.hour} testID={testID + '-hour'}
        onSelect={(hour) => setTime((previous) => ({ ...previous, hour }))} />
      <TimeColumn label="Minute" options={minutes} value={time.minute} testID={testID + '-minute'}
        onSelect={(minute) => setTime((previous) => ({ ...previous, minute }))} />
      <View style={styles.column}>
        <Text style={styles.label}>AM / PM</Text>
        <View style={styles.period}>
          {(['AM', 'PM'] as const).map((period) => <TimeChoice key={period} label={period} selected={period === time.period}
            testID={testID + '-' + period} onPress={() => setTime((previous) => ({ ...previous, period }))} />)}
        </View>
      </View>
    </View>
    <Action label="Set time" icon="check" testID={testID + '-confirm'} onPress={() => onSelect(time)} />
    <TextAction label="Cancel time" onPress={cancel} />
  </View></Phase>;
}

function TimeColumn({ label, options, value, testID, onSelect }: {
  label: 'Hour' | 'Minute'; options: number[]; value: number; testID: string; onSelect: (value: number) => void;
}) {
  const styles = useStyles();
  const { fontScale } = useWindowDimensions();
  const rowHeight = Math.max(44, Math.ceil(24 * fontScale));
  const [initialIndex] = useState(() => Math.max(0, options.indexOf(value) - 1));
  return <View style={styles.column}>
    <Text style={styles.label}>{label}</Text>
    <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ height: rowHeight * 3 }}
      testID={testID} accessibilityLabel={label} contentOffset={{ x: 0, y: initialIndex * rowHeight }}
      snapToInterval={rowHeight} decelerationRate="fast" persistentScrollbar>
      {options.map((option) => <TimeChoice key={option} label={label === 'Minute' ? String(option).padStart(2, '0') : String(option)}
        rowHeight={rowHeight} selected={value === option} testID={`${testID}-${option}`} onPress={() => onSelect(option)} />)}
    </ScrollView>
  </View>;
}

function TimeChoice({ label, selected, testID, onPress, rowHeight }: {
  label: string; selected: boolean; testID: string; onPress: () => void; rowHeight?: number;
}) {
  const styles = useStyles();
  const type = useTypography();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} testID={testID} onPress={onPress}
    style={({ pressed }) => [styles.timeCell, rowHeight ? { height: rowHeight } : undefined, selected && styles.chosen, pressed && styles.pressed]}>
    <Text style={selected ? styles.selectedText : type.body}>{label}</Text>
  </Pressable>;
}

const useStyles = createThemedStyles((color) => ({
  field: { gap: 7 },
  label: { color: color.text, fontSize: 14, fontWeight: '600' },
  trigger: { minHeight: 50, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  pickerValue: { flexShrink: 1 },
  indicator: { transform: [{ rotate: '90deg' }] },
  indicatorOpen: { transform: [{ rotate: '-90deg' }] },
  open: { borderColor: color.blue, backgroundColor: color.accentSurface },
  panel: { gap: 10, padding: 9, borderRadius: 14, backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1 },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center' },
  monthBar: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  month: { flex: 1, textAlign: 'center' },
  monthButton: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 22 },
  disabledNav: { opacity: 0.35 },
  day: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 8 },
  today: { borderWidth: 1.5, borderColor: color.blue },
  disabledDay: { opacity: 0.35 },
  disabledText: { color: color.subtle, fontSize: 16 },
  time: { fontSize: 24, fontWeight: '600', fontVariant: ['tabular-nums'], color: color.text, textAlign: 'center' },
  columns: { flexDirection: 'row', gap: 8 },
  column: { flex: 1, alignItems: 'stretch', gap: 6 },
  period: { gap: 2 },
  timeCell: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 8 },
  chosen: { backgroundColor: color.accentSurface },
  selectedText: { color: color.blue, fontSize: 16, fontWeight: '700' },
  pressed: { opacity: 0.7 },
}));
