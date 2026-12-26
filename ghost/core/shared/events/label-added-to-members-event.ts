type LabelAddedToMembersOptions = {
  readonly labelId: string;
  readonly memberIds: readonly string[];
  readonly isBulk: boolean;
};

export class LabelAddedToMembersEvent {
  readonly timestamp = new Date();
  readonly data: LabelAddedToMembersOptions;

  constructor(options: LabelAddedToMembersOptions) {
    this.data = { ...options, memberIds: [...options.memberIds] };
  }
}
