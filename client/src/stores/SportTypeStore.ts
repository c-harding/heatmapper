import { routeTypeMap, sportGroups, sportTypes } from '@strava-heatmapper/shared/interfaces';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

import { type DropdownOption } from '@/components/ui/UIDropdown.vue';
import { useActivityStore } from '@/stores/ActivityStore';
import { doesSportTypeMatch, type FilterModel } from '@/types/FilterModel';

export const useSportTypeStore = defineStore('sportType', () => {
  const requestedMore = ref(false);

  return { requestedMore };
});

const showMoreButton = {
  label: 'Show more…',
  value: 'SHOW_MORE',
} as const satisfies DropdownOption;

/** The sport type of a filter, and the options to choose it from. */
export function useSportTypeFilter(model: FilterModel) {
  const activityStore = useActivityStore();
  const sportTypeStore = useSportTypeStore();

  const sports = computed(() => {
    const allSportsReponse = { sportTypes, sportGroups, showMoreButton: false };

    if (sportTypeStore.requestedMore || !activityStore.availableSports) {
      return allSportsReponse;
    }

    const availableSportsResponse = { showMoreButton: true, ...activityStore.availableSports };

    if (!model.sportType) {
      return availableSportsResponse;
    }

    const foundInAvailableSports =
      model.sportType in activityStore.availableSports.sportGroups ||
      model.sportType in activityStore.availableSports.sportTypes;

    if (foundInAvailableSports) {
      return availableSportsResponse;
    } else {
      return allSportsReponse;
    }
  });

  const filter = computed({
    get: () => model.sportType,
    set(value: string | undefined) {
      if (value === showMoreButton.value) {
        sportTypeStore.requestedMore = true;
      } else {
        model.sportType = value;
      }
    },
  });

  const dropdownOptions = computed<DropdownOption[][]>(() => [
    mapSportTypes(sports.value.sportGroups, activityStore.useRoutes),
    mapSportTypes(sports.value.sportTypes, activityStore.useRoutes),
    sports.value.showMoreButton ? [showMoreButton] : [],
  ]);

  return { filter, dropdownOptions };
}

function mapSportTypes(sportTypes: Record<string, string>, useRoutes: boolean): DropdownOption[] {
  return Object.entries(sportTypes)
    .map(([value, label]) => ({
      value,
      label,
      disabled:
        useRoutes &&
        !Object.values(routeTypeMap).some((sportType) => doesSportTypeMatch(value, sportType)),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
