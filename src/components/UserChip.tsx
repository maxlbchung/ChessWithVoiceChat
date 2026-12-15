import { useIdentityStore } from '../store/identityStore';

// The signed-in handle + rating chip at the right of the top bar.
export function UserChip() {
  const { identity, rating, avatar } = useIdentityStore();
  return (
    <div className="user-chip">
      {identity ? (
        <>
          {avatar ? (
            <img className="user-chip-avatar" src={avatar} alt="" />
          ) : (
            <span className="user-chip-avatar placeholder" aria-hidden>
              {identity.handle.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="handle">{identity.handle}</span>
          <span className="rating">{rating}</span>
        </>
      ) : (
        <span className="handle muted">not signed in</span>
      )}
    </div>
  );
}
