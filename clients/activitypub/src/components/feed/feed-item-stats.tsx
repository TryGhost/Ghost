import NewNoteModal from '@components/modals/new-note-modal';
import React, { useEffect, useRef, useState } from 'react';
import { ActorProperties } from '@tryghost/admin-x-framework/api/activitypub';
import {
  AnimatedNumber,
  Button,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from '@tryghost/shade/components';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import { backendSupportsQuotes, isQuotable } from '@utils/quote-preview';
import {
  useDerepostMutationForUser,
  useLikeMutationForUser,
  useRepostMutationForUser,
  useUnlikeMutationForUser,
} from '@hooks/use-activity-pub-queries';
import { useKeyboardShortcuts } from '@hooks/use-keyboard-shortcuts';
import type { ObjectWithReplyContext } from '@utils/reply-context';

interface FeedItemStatsProps {
  actor: ActorProperties;
  object: ObjectWithReplyContext;
  likeCount: number;
  commentCount: number;
  repostCount: number;
  layout: string;
  disabled?: boolean;
  buttonClassName?: string;
  onLikeClick: () => void;
  onCommentClick?: () => void;
  onReplyCountChange?: (increment: number) => void;
}

const FeedItemStats: React.FC<FeedItemStatsProps> = ({
  actor,
  object,
  likeCount,
  commentCount,
  repostCount: initialRepostCount,
  layout,
  disabled = false,
  buttonClassName = '',
  onLikeClick,
  onCommentClick,
  onReplyCountChange,
}) => {
  const [isLiked, setIsLiked] = useState(object.liked);
  const [isReposted, setIsReposted] = useState(object.reposted);
  const [showReplyModal, setShowReplyModal] = useState(false);
  const [showQuoteModal, setShowQuoteModal] = useState(false);
  const statsRef = useRef<HTMLDivElement>(null);

  useKeyboardShortcuts({
    isReplyAvailable: !onCommentClick && layout !== 'reply',
    onOpenReply: () => setShowReplyModal(true),
    componentRef: statsRef,
  });

  useEffect(() => {
    setIsLiked(object.liked);
    setIsReposted(object.reposted);
  }, [object.liked, object.reposted]);

  useEffect(() => {
    setRepostCount(initialRepostCount);
  }, [initialRepostCount]);

  const likeMutation = useLikeMutationForUser('index');
  const unlikeMutation = useUnlikeMutationForUser('index');
  const repostMutation = useRepostMutationForUser('index');
  const derepostMutation = useDerepostMutationForUser('index');
  const [repostCount, setRepostCount] = useState(initialRepostCount);

  const handleLikeClick = async (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    if (!isLiked) {
      likeMutation.mutate(object.id, {
        onError() {
          setIsLiked(false);
        },
      });
    } else {
      unlikeMutation.mutate(object.id);
    }
    setIsLiked(!isLiked);
    onLikeClick();
  };

  const handleCommentClick = (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();

    if (onCommentClick) {
      onCommentClick();
    } else {
      setShowReplyModal(true);
    }
  };

  const buttonClass = `px-2 gap-1.5 font-normal text-md [&_svg]:size-[18px] transition-color ap-action-button text-reaction-foreground hover:text-reaction-foreground hover:bg-black/[3%] dark:hover:bg-gray-950 ${layout === 'inbox' ? 'rounded-md' : ''} ${buttonClassName}`;

  const handleRepostClick = (e?: React.MouseEvent<HTMLElement>) => {
    e?.stopPropagation();

    if (!isReposted) {
      repostMutation.mutate(object.id, {
        onError() {
          setIsReposted(false);
          setRepostCount(repostCount - 1);
        },
      });
      setRepostCount(repostCount + 1);
    } else {
      derepostMutation.mutate(object.id);
      setRepostCount(repostCount - 1);
    }

    setIsReposted(!isReposted);
  };

  // Backends that predate quote posts keep the one-click repost
  const canQuote = backendSupportsQuotes(object) && isQuotable(object);

  const renderRepostButton = (onClick: (e: React.MouseEvent<HTMLElement>) => void) => (
    <Button
      className={`${buttonClass} ${isReposted && 'text-green-500 hover:text-green-500'}`}
      data-testid="repost-button"
      disabled={disabled}
      id="repost"
      title={canQuote ? 'Repost or quote' : isReposted ? 'Undo repost' : 'Repost'}
      variant="ghost"
      onClick={onClick}
    >
      <LucideIcon.RefreshCw className={`${isReposted && 'text-green-500'}`} />
      {layout !== 'inbox' && (
        <AnimatedNumber
          className={repostCount === 0 ? '-ml-1.5 w-0 overflow-hidden' : ''}
          spinTiming={{ duration: 300 }}
          value={repostCount}
        />
      )}
    </Button>
  );

  return (
    <>
      <div ref={statsRef} className={`flex ${layout !== 'inbox' && 'gap-1'}`}>
        <Button
          className={`${buttonClass} ${isLiked && 'text-reaction-liked hover:text-reaction-liked'}`}
          data-testid="like-button"
          disabled={disabled}
          id="like"
          title={`${isLiked ? 'Undo like' : 'Like'}`}
          variant="ghost"
          onClick={(e?: React.MouseEvent<HTMLElement>) => {
            e?.stopPropagation();
            if (e) {
              handleLikeClick(e);
            }
          }}
        >
          <LucideIcon.Heart className={isLiked ? 'fill-current' : undefined} />
          {layout !== 'inbox' && (
            <AnimatedNumber
              className={likeCount === 0 ? '-ml-1.5 w-0 overflow-hidden' : ''}
              spinTiming={{ duration: 300 }}
              value={likeCount}
            />
          )}
        </Button>
        <Button
          className={`${buttonClass}`}
          data-testid="reply-button"
          disabled={disabled}
          id="comment"
          title="Reply"
          variant="ghost"
          onClick={handleCommentClick}
        >
          <LucideIcon.MessageCircle className="-mr-px" />
          {layout !== 'inbox' && commentCount > 0 && formatNumber(commentCount)}
        </Button>
        {canQuote ? (
          <Popover>
            <PopoverTrigger asChild>
              {renderRepostButton((e) => e.stopPropagation())}
            </PopoverTrigger>
            <PopoverContent
              align={layout === 'modal' ? 'start' : 'end'}
              alignOffset={layout === 'modal' ? -12 : 0}
              className="p-2"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex w-48 flex-col">
                <PopoverClose asChild>
                  <Button
                    className="justify-start rounded-menu-item"
                    data-testid="repost-menu-item"
                    shape="rounded"
                    variant="ghost"
                    onClick={handleRepostClick}
                  >
                    <LucideIcon.RefreshCw />
                    {isReposted ? 'Undo repost' : 'Repost'}
                  </Button>
                </PopoverClose>
                <PopoverClose asChild>
                  <Button
                    className="justify-start rounded-menu-item"
                    data-testid="quote-menu-item"
                    shape="rounded"
                    variant="ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowQuoteModal(true);
                    }}
                  >
                    <LucideIcon.Quote />
                    Quote
                  </Button>
                </PopoverClose>
              </div>
            </PopoverContent>
          </Popover>
        ) : (
          renderRepostButton(handleRepostClick)
        )}
      </div>

      {showReplyModal && (
        <NewNoteModal
          open={showReplyModal}
          replyTo={{
            object: object,
            actor: actor,
          }}
          onOpenChange={(open) => {
            setShowReplyModal(open);
          }}
          onReply={() => {
            onReplyCountChange?.(1);
            setShowReplyModal(false);
          }}
          onReplyError={() => {
            onReplyCountChange?.(-1);
          }}
        />
      )}

      {showQuoteModal && (
        <NewNoteModal
          open={showQuoteModal}
          quoteOf={{
            object: object,
            actor: actor,
          }}
          onOpenChange={(open) => {
            setShowQuoteModal(open);
          }}
        />
      )}
    </>
  );
};

export default FeedItemStats;
