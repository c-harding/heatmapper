<script lang="ts">
import { type MapItemStats } from '@strava-heatmapper/shared/interfaces';

import { getElevationGain, getElevationLoss } from '@/utils/elevationConfig';
import { formatDuration, formatKilometers, formatMeters } from '@/utils/numberFormat';

const [ascentArrow, descentArrow] = document.dir === 'rtl' ? ['↖', '↙'] : ['↗', '↘'];

export function formatItemStats(
  item: MapItemStats,
  additionalStats?: (string | false | undefined | null)[],
): string[] {
  const distanceString = formatKilometers(item.distance);
  const movingTime = !item.route && item.movingTime ? formatDuration(item.movingTime) : undefined;

  let elevationString: string | undefined;
  if (item.elevation) {
    const elevationGain = getElevationGain(item);
    const elevationGainString = elevationGain
      ? `${ascentArrow} ${formatMeters(elevationGain)}`
      : undefined;

    const elevationLoss = getElevationLoss(item);
    const elevationLossString = elevationLoss
      ? `${descentArrow} ${formatMeters(elevationLoss)}`
      : undefined;

    if (elevationGain !== undefined && elevationLoss !== undefined) {
      elevationString = `${elevationGainString} ${elevationLossString}`;
    } else {
      elevationString = elevationGainString ?? elevationLossString;
    }
  }

  return [distanceString, elevationString, movingTime, ...(additionalStats ?? [])].filter(
    (stat): stat is string => Boolean(stat),
  );
}
</script>

<script setup lang="ts">
import { computed } from 'vue';

import StatsList, { type StatIcon } from './StatsList.vue';

const { item, additionalStats } = defineProps<{
  item: MapItemStats;
  additionalStats?: (string | false | undefined | null)[];
  icons?: StatIcon[];
}>();

const stats = computed(() => formatItemStats(item, additionalStats));
</script>

<template>
  <StatsList :stats :icons />
</template>
