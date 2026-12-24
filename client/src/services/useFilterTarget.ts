import { inject, type InjectionKey, provide } from 'vue';

import { useActivityStore } from '@/stores/ActivityStore';
import { type FilterModel } from '@/types/FilterModel';

/** A filter the filter tab edits. */
export interface FilterTarget {
  /** The values, changed in place */
  readonly model: FilterModel;
  /** The values that narrow the list, for the tab's summary */
  readonly liveModel: FilterModel;
  /** Whether the tab offers to save the values as the default */
  readonly saveable: boolean;
}

const filterTargetToken: InjectionKey<FilterTarget> = Symbol('FilterTarget');

export function provideFilterTarget(target: FilterTarget) {
  provide(filterTargetToken, target);
}

/** The filter provided above, or else the one the activities page shows. */
export function useFilterTarget(): FilterTarget {
  return inject(filterTargetToken, useActivityFilterTarget, true);
}

function useActivityFilterTarget(): FilterTarget {
  const activityStore = useActivityStore();
  return {
    get model() {
      return activityStore.filterModel;
    },
    get liveModel() {
      return activityStore.liveFilterModel;
    },
    saveable: true,
  };
}
