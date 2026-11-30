import { TableImporter } from './table-importer';
import { randomDateBetween } from '../utils/random';
import { toDatabaseDate, type DatabaseDate } from '../../../lib/db-types/date';
import type { Knex } from 'knex';

type Member = {
  id: string;
  created_at: DatabaseDate;
  status: string;
};

type MemberStatusEvent = {
  id: string;
  member_id: string;
  from_status: string | null;
  to_status: string;
  created_at: string;
};

class MembersStatusEventsImporter extends TableImporter<MemberStatusEvent, Member> {
  static table = 'members_status_events';
  static dependencies = ['members'];

  declare events: MemberStatusEvent[];

  constructor(knex: Knex, transaction: Knex.Transaction) {
    super(MembersStatusEventsImporter.table, knex, transaction);
  }

  async import(quantity?: number): Promise<void> {
    let offset = 0;
    const limit = 100000;

    while (true) {
      const members: Member[] = await this.transaction
        .select('id', 'created_at', 'status')
        .from('members')
        .limit(limit)
        .offset(offset);

      if (members.length === 0) {
        break;
      }

      await this.importForEach(members, quantity !== undefined ? quantity / members.length : 2);
      offset += limit;
    }
  }

  setReferencedModel(model: Member): void {
    this.events = [
      {
        id: this.fastFakeObjectId(),
        member_id: model.id,
        from_status: null,
        to_status: 'free',
        created_at: toDatabaseDate(model.created_at),
      },
    ];
    if (model.status !== 'free') {
      this.events.push({
        id: this.fastFakeObjectId(),
        member_id: model.id,
        from_status: 'free',
        to_status: model.status,
        created_at: toDatabaseDate(randomDateBetween(model.created_at, new Date())),
      });
    }
  }

  generate(): MemberStatusEvent | null {
    const event = this.events.pop();
    if (!event) {
      return null;
    }
    return event;
  }
}

module.exports = MembersStatusEventsImporter;
