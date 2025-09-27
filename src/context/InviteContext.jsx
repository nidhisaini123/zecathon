import React, { createContext, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import supabase from '../supabaseClient';

// Create context
export const InviteContext = createContext();

/**
 * InviteProvider Component
 * 
 * Manages friend invites state and functionality:
 * - Subscribes to realtime invite notifications
 * - Provides methods to send, accept, and decline invites
 * - Maintains lists of sent, received, and pending invites
 * - NEW: Manages battle creation and real-time coordination
 */
export const InviteProvider = ({ children }) => {
  const navigate = useNavigate();
  const [session, setSession] = useState(null);
  const currentUserId = session?.user?.id;
  
  // State for invites
  const [receivedInvites, setReceivedInvites] = useState([]);
  const [sentInvites, setSentInvites] = useState([]);
  const [loading, setLoading] = useState(true);
  
  // NEW: State for battles
  const [activeBattle, setActiveBattle] = useState(null);
  const [battleLoading, setBattleLoading] = useState(false);
  const [processedInvites, setProcessedInvites] = useState(new Set());
  
  // Check if database tables exist
  const checkDatabaseTables = async () => {
    try {
      // Try to query the battles table
      const { data, error } = await supabase
        .from('battles')
        .select('id')
        .limit(1);
        
      if (error && error.code === '42P01') {
        console.error('Battles table does not exist. Please run the database migrations.');
        return false;
      }
      
      return true;
    } catch (error) {
      console.error('Database connection error:', error);
      return false;
    }
  };

  // Get and subscribe to auth session
  useEffect(() => {
    // Get initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
    });
    
    // Subscribe to session changes
    const { data: authListener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session);
      }
    );
    
    // Cleanup subscription
    return () => {
      authListener?.subscription?.unsubscribe();
    };
  }, []);

  // Check database tables when user is authenticated
  useEffect(() => {
    if (currentUserId) {
      checkDatabaseTables();
      // Clear processed invites when user changes
      setProcessedInvites(new Set());
      // Clean up old invites when user logs in
      cleanupOldInvites();
    } else {
      // Clear processed invites when user logs out
      setProcessedInvites(new Set());
    }
  }, [currentUserId]);
  
  // Load all invites for the current user
  const loadInvites = async () => {
    if (!currentUserId) {
      setReceivedInvites([]);
      setSentInvites([]);
      setLoading(false);
      return;
    }
    
    setLoading(true);
      setLoading(true);
      
      try {
        // Load received invites (where user is receiver)
        const { data: received, error: receivedError } = await supabase
          .from('friend_invites')
          .select('*')
          .eq('receiver_id', currentUserId)
          .eq('status', 'pending');
        
        // If we have received invites, fetch the sender profiles separately
        if (received && received.length > 0) {
          const senderIds = received.map(invite => invite.sender_id);
          const { data: senderProfiles, error: senderProfilesError } = await supabase
            .from('profiles')
            .select('*')
            .in('id', senderIds);
          
          if (senderProfiles && !senderProfilesError) {
            // Create a map of profiles for easy lookup
            const profileMap = {};
            senderProfiles.forEach(profile => {
              profileMap[profile.id] = profile;
            });
            
            // Add sender profile information to each invite
            received.forEach(invite => {
              invite.sender = profileMap[invite.sender_id] || { username: 'Unknown User' };
            });
          }
        }
        
        if (receivedError) throw receivedError;
        
        // Load sent invites (where user is sender)
        const { data: sent, error: sentError } = await supabase
          .from('friend_invites')
          .select('*')
          .eq('sender_id', currentUserId)
          .eq('status', 'pending');
        
        // If we have sent invites, fetch the receiver profiles separately
        if (sent && sent.length > 0) {
          const receiverIds = sent.map(invite => invite.receiver_id);
          const { data: receiverProfiles, error: receiverProfilesError } = await supabase
            .from('profiles')
            .select('*')
            .in('id', receiverIds);
          
          if (receiverProfiles && !receiverProfilesError) {
            // Create a map of profiles for easy lookup
            const profileMap = {};
            receiverProfiles.forEach(profile => {
              profileMap[profile.id] = profile;
            });
            
            // Add receiver profile information to each invite
            sent.forEach(invite => {
              invite.receiver = profileMap[invite.receiver_id] || { username: 'Unknown User' };
            });
          }
        }
        
        if (sentError) throw sentError;
        
        setReceivedInvites(received || []);
        setSentInvites(sent || []);
      } catch (error) {
        console.error('Error loading invites:', error);
        console.error(`Failed to send invite: ${error.message || 'Unknown error'}`);
      } finally {
        setLoading(false);
      }
  };
  
  // Load existing invites on mount and when user changes
  useEffect(() => {
    if (currentUserId) {
      loadInvites();
    }
  }, [currentUserId]);

  // Subscribe to realtime updates for new invites and invite status changes
  useEffect(() => {
    if (!currentUserId) {
      console.log('No current user ID, skipping subscription setup');
      return;
    }
    
    console.log('Setting up real-time subscription for user:', currentUserId);
    
    const inviteChannel = supabase
      .channel('invite-notifications')
      .on('postgres_changes', 
        { 
          event: 'INSERT', 
          schema: 'public', 
          table: 'friend_invites',
          filter: `receiver_id=eq.${currentUserId}`
        }, 
        async (payload) => {
          console.log('New invite received:', payload);
          
          // Get the full invite
          const { data: inviteData, error: inviteError } = await supabase
            .from('friend_invites')
            .select('*')
            .eq('id', payload.new.id)
            .single();
            
          // Get the sender profile separately
          let data = inviteData;
          let error = inviteError;
          
          if (inviteData && !inviteError) {
            const { data: senderData, error: senderError } = await supabase
              .from('profiles')
              .select('*')
              .eq('id', inviteData.sender_id)
              .single();
              
            if (senderData && !senderError) {
              // Add sender profile to invite data
              data = {
                ...inviteData,
                sender: senderData
              };
            }
            error = senderError;
          }
            
          if (error) {
            console.error('Error fetching new invite details:', error);
            return;
          }
          
          // Add to received invites
          setReceivedInvites(prev => [...prev, data]);
          
          // Log notification
          if (payload.event === 'INSERT' && payload.new.receiver_id === currentUserId) {
            console.log('You received a new battle invite!');
          }
        }
      )
      .on('postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'friend_invites',
          filter: `sender_id=eq.${currentUserId} OR receiver_id=eq.${currentUserId}`
        },
        async (payload) => {
          console.log('Invite status updated:', payload);
          
          // If invite was accepted and has a battle_id, navigate the sender to battle
          if (payload.new.status === 'accepted' && payload.new.battle_id && payload.new.sender_id === currentUserId) {
            console.log('=== INVITECONTEXT: Your invite was accepted! Navigating to battle...');
            console.log('Current pathname:', window.location.pathname);
            console.log('Battle type:', payload.new.battle_type);
            console.log('Invite payload:', payload.new);
            
            // Check if we've already processed this invite
            if (processedInvites.has(payload.new.id)) {
              console.log('Invite already processed, skipping navigation');
              return;
            }
            
            // Check if we're already on a battle page to prevent duplicate navigation
            if (window.location.pathname.includes('/battle-arena') || window.location.pathname.includes('/team-battle-arena')) {
              console.log('Already on battle page, skipping navigation');
              return;
            }
            
            // Check if we're on team battle setup page - let local subscription handle it
            if (window.location.pathname.includes('/team-battle-setup')) {
              console.log('On team battle setup page, letting local subscription handle navigation');
              return;
            }
            
            console.log('Navigation conditions met - proceeding with navigation');
            
            // Mark this invite as processed
            setProcessedInvites(prev => new Set([...prev, payload.new.id]));
            
            try {
              // Get the battle details
              const { data: battleData, error: battleError } = await supabase
                .from('battles')
                .select('*')
                .eq('id', payload.new.battle_id)
                .single();
                
                if (battleError) {
                  console.error('Error fetching battle data for inviter:', battleError);
                  return;
                }
              
              if (battleData) {
                console.log('Battle data retrieved:', battleData);
                // Navigate to appropriate battle arena
                const isSoloBattle = battleData.battle_type === 'solo';
                const battleConfig = battleData.battle_config || {};
                console.log('Is solo battle:', isSoloBattle);
                console.log('Battle config:', battleConfig);
                
                // Get opponent name from profiles table
                let opponentName = 'Opponent';
                try {
                  const { data: opponentProfile } = await supabase
                    .from('profiles')
                    .select('username, email')
                    .eq('id', payload.new.receiver_id)
                    .single();
                  
                  if (opponentProfile) {
                    opponentName = opponentProfile.username || opponentProfile.email || 'Opponent';
                  }
                } catch (profileError) {
                  console.warn('Could not fetch opponent profile:', profileError);
                }
              
              // Navigate to appropriate battle arena with battle state
              const battleUrl = isSoloBattle ? '/battle-arena' : '/team-battle-arena';
              const state = isSoloBattle ? {
                battleId: battleData.id,
                battleType: 'user-vs-user',
                battleConfig: battleConfig,
                opponentId: payload.new.receiver_id,
                opponentName: opponentName,
                isInviteBattle: true,
                isInviter: true // Add flag to identify inviter
              } : {
                battleId: battleData.id,
                battleType: 'team-vs-ai',
                battleConfig: battleConfig,
                teammateId: payload.new.receiver_id,
                teammateName: opponentName,
                isInviteBattle: true,
                isInviter: true // Add flag to identify inviter
              };
              
              console.log('Battle URL:', battleUrl);
              console.log('Navigation state:', state);
              
              // Store state and navigate
              try {
                // Store state in sessionStorage first
                sessionStorage.setItem('battleState', JSON.stringify(state));
                
                console.log('Navigating inviter to battle:', battleUrl, 'with state:', state);
                
                // For both solo and team battles, use React Router navigation
                const navigationState = {
                  ...state,
                  selectedModel: battleConfig.selectedModel || { name: 'AI Model' },
                  selectedLayer: battleConfig.selectedLayer || { name: 'Battle Layer' },
                  difficulty: battleConfig.difficulty || 'Medium',
                  battleFocus: battleConfig.battleFocus || 'Creative',
                  scenarioType: battleConfig.scenarioType || 'N/A'
                };
                
                console.log('Attempting React Router navigation to:', battleUrl);
                console.log('Navigation state:', navigationState);
                console.log('Navigate function available:', typeof navigate);
                
                // Use setTimeout to ensure navigation happens after current event loop
                setTimeout(() => {
                  if (typeof navigate === 'function') {
                    try {
                      navigate(battleUrl, { 
                        state: navigationState,
                        replace: true
                      });
                      console.log('React Router navigation successful');
                    } catch (navError) {
                      console.error('React Router navigation failed:', navError);
                      // Fallback to window.location.href if React Router fails
                      console.log('Falling back to window.location.href');
                      window.location.href = battleUrl;
                    }
                  } else {
                    console.error('Navigate function not available, using window.location.href');
                    window.location.href = battleUrl;
                  }
                }, 100);
              } catch (navError) {
                console.error('Navigation error:', navError);
                // Try direct navigation as fallback
                const fallbackState = isSoloBattle ? {
                  battleId: battleData.id,
                  battleType: 'user-vs-user',
                  isInviteBattle: true,
                  isInviter: true,
                  selectedModel: { name: 'AI Model' },
                  selectedLayer: { name: 'Battle Layer' },
                  difficulty: 'Medium',
                  battleFocus: 'Creative',
                  scenarioType: 'N/A'
                } : {
                  battleId: battleData.id,
                  battleType: 'team-vs-ai',
                  isInviteBattle: true,
                  isInviter: true,
                  selectedModel: { name: 'AI Model' },
                  selectedLayer: { name: 'Battle Layer' },
                  difficulty: 'Medium',
                  battleFocus: 'Creative',
                  scenarioType: 'N/A'
                };
                
                // Store fallback state and navigate
                sessionStorage.setItem('battleState', JSON.stringify(fallbackState));
                navigate(battleUrl, { 
                  state: fallbackState,
                  replace: true
                });
              }
                
                console.log('Successfully navigated inviter to battle:', battleData.id);
              }
            } catch (error) {
              console.error('Error handling inviter navigation:', error);
            }
          }
          
          // Handle different status updates
          if (payload.new.status === 'completed' || payload.new.status === 'expired') {
            // Remove from received/sent invites since they're no longer pending
            setReceivedInvites(prev => prev.filter(invite => invite.id !== payload.new.id));
            setSentInvites(prev => prev.filter(invite => invite.id !== payload.new.id));
          } else {
            // Refresh invites to update UI for other status changes
            loadInvites();
          }
        }
      )
      .subscribe((status) => {
        console.log('Invite subscription status:', status);
      });
      
    // Cleanup subscription
    return () => {
      console.log('Cleaning up invite subscription');
      supabase.removeChannel(inviteChannel);
    };
  }, [currentUserId]);

  // NEW: Subscribe to battle updates
  useEffect(() => {
    if (!currentUserId) return;

    const battleChannel = supabase
      .channel('battle-updates')
      .on('postgres_changes', 
        { 
          event: '*', 
          schema: 'public', 
          table: 'battles',
          filter: `player1_id=eq.${currentUserId} OR player2_id=eq.${currentUserId}`
        }, 
        async (payload) => {
          console.log('Battle update received:', payload);
          
          if (payload.event === 'INSERT') {
            // New battle created
            const { data: battleData, error } = await supabase
              .from('battles')
              .select('*')
              .eq('id', payload.new.id)
              .single();
              
            if (!error && battleData) {
              setActiveBattle(battleData);
            }
          } else if (payload.event === 'UPDATE') {
            // Battle updated
            setActiveBattle(prev => prev?.id === payload.new.id ? payload.new : prev);
          }
        }
      )
      .on('postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'battle_events',
          filter: `user_id=eq.${currentUserId}`
        },
        async (payload) => {
          console.log('Battle event received:', payload);
          // Handle battle events (user joined, response submitted, etc.)
        }
      )
      .subscribe();
      
    return () => {
      supabase.removeChannel(battleChannel);
    };
  }, [currentUserId]);

  /**
   * NEW: Create a battle record when invite is accepted
   * @param {string} inviteId - ID of the accepted invite
   * @param {Object} battleConfig - Battle configuration from inviter
   * @returns {Promise} - Result of the operation
   */
  const createBattle = async (inviteId, battleConfig) => {
    if (!currentUserId || !inviteId) return { success: false };
    
    try {
      setBattleLoading(true);
      console.log('Creating battle for invite:', inviteId);
      
      // Get the invite details
      const { data: invite, error: inviteError } = await supabase
        .from('friend_invites')
        .select('*')
        .eq('id', inviteId)
        .single();
        
      if (inviteError) {
        console.error('Error fetching invite:', inviteError);
        throw inviteError;
      }
      
      // Check if battle already exists for this invite
      const { data: existingBattles, error: existingError } = await supabase
        .from('battles')
        .select('*')
        .eq('invite_id', inviteId);
        
      if (existingError) {
        console.error('Error checking for existing battles:', existingError);
        throw existingError;
      }
        
      if (existingBattles && existingBattles.length > 0) {
        console.log('Battle already exists for this invite:', existingBattles[0].id);
        return { success: true, data: existingBattles[0] };
      }
      
      console.log('Creating battle for invite:', invite);
      
      // Create battle record
      const battle = {
        invite_id: inviteId,
        player1_id: invite.sender_id,
        player2_id: invite.receiver_id,
        battle_type: invite.battle_type || 'solo',
        status: 'waiting',
        battle_config: battleConfig || {}
      };
      
      const { data: battleData, error: battleError } = await supabase
        .from('battles')
        .insert(battle)
        .select()
        .single();
        
      if (battleError) {
        console.error('Error creating battle:', battleError);
        throw battleError;
      }
      
      console.log('Battle created successfully:', battleData.id);
      
      // Create battle event
      await supabase
        .from('battle_events')
        .insert({
          battle_id: battleData.id,
          event_type: 'battle_started',
          user_id: currentUserId,
          event_data: { battle_config: battleConfig }
        });
      
      setActiveBattle(battleData);
      
      return { success: true, data: battleData };
      
    } catch (error) {
      console.error('Error creating battle:', error);
      return { success: false, error };
    } finally {
      setBattleLoading(false);
    }
  };

  /**
   * NEW: Get battle details
   * @param {string} battleId - Battle ID
   * @returns {Promise} - Battle data
   */
  const getBattle = async (battleId) => {
    if (!battleId) return { success: false };
    
    try {
      const { data, error } = await supabase
        .from('battles')
        .select('*')
        .eq('id', battleId)
        .single();
        
      if (error) throw error;
      
      return { success: true, data };
    } catch (error) {
      console.error('Error getting battle:', error);
      return { success: false, error };
    }
  };

  /**
   * NEW: Activate battle when both users join
   * @param {string} battleId - Battle ID
   * @returns {Promise} - Result of the operation
   */
  const activateBattle = async (battleId) => {
    if (!battleId) return { success: false };
    
    try {
      // Get current battle
      const { data: battle, error: battleError } = await supabase
        .from('battles')
        .select('*')
        .eq('id', battleId)
        .single();
        
      if (battleError) {
        console.error('Error fetching battle:', battleError);
        throw battleError;
      }
      
      // Only activate if battle is in 'waiting' status
      if (battle.status !== 'waiting') {
        console.log('Battle is already active or completed');
        return { success: true, data: battle };
      }
      
      // Generate challenge prompt if not already set
      let challengePrompt = battle.challenge_prompt;
      if (!challengePrompt && battle.battle_config) {
        const config = battle.battle_config;
        const layer = config.selectedLayer?.name || 'Battle Layer';
        const difficulty = config.difficulty || 'Medium';
        const focus = config.battleFocus || 'Creative';
        
        // Generate a challenge prompt based on the configuration
        challengePrompt = `Create a ${focus.toLowerCase()} prompt for a ${difficulty.toLowerCase()} challenge in the ${layer} environment. The prompt should be engaging, challenging, and test the participants' skills in ${focus.toLowerCase()} thinking.`;
      }
      
      // Update battle to active status with challenge prompt
      const { data: updatedBattle, error: updateError } = await supabase
        .from('battles')
        .update({ 
          status: 'active',
          challenge_prompt: challengePrompt,
          started_at: new Date().toISOString()
        })
        .eq('id', battleId)
        .select()
        .single();
        
      if (updateError) {
        console.error('Error activating battle:', updateError);
        throw updateError;
      }
      
      // Create battle event
      await supabase
        .from('battle_events')
        .insert({
          battle_id: battleId,
          event_type: 'battle_activated',
          user_id: currentUserId,
          event_data: { challenge_prompt: challengePrompt }
        });
      
      console.log('Battle activated successfully');
      return { success: true, data: updatedBattle };
      
    } catch (error) {
      console.error('Error activating battle:', error);
      return { success: false, error };
    }
  };

  /**
   * NEW: Submit battle response
   * @param {string} battleId - Battle ID
   * @param {string} response - User's response
   * @returns {Promise} - Result of the operation
   */
  const submitBattleResponse = async (battleId, response) => {
    if (!currentUserId || !battleId || !response) return { success: false };
    
    try {
      // Get current battle
      const { data: battle, error: battleError } = await supabase
        .from('battles')
        .select('*')
        .eq('id', battleId)
        .single();
        
      if (battleError) {
        console.error('Error fetching battle:', battleError);
        throw battleError;
      }
      
      // Determine which player this user is
      const isPlayer1 = battle.player1_id === currentUserId;
      const isPlayer2 = battle.player2_id === currentUserId;
      
      if (!isPlayer1 && !isPlayer2) {
        throw new Error('User is not a participant in this battle');
      }
      
      const responseField = isPlayer1 ? 'player1_response' : 'player2_response';
      
      // Check if user has already submitted a response
      if (battle[responseField]) {
        console.log('User has already submitted a response');
        return { success: true, data: battle };
      }
      
      // Update battle with response (don't change status here)
      const { data: updatedBattle, error: updateError } = await supabase
        .from('battles')
        .update({ 
          [responseField]: response
        })
        .eq('id', battleId)
        .select()
        .single();
        
      if (updateError) {
        console.error('Error updating battle with response:', updateError);
        throw updateError;
      }
      
      // Create battle event
      await supabase
        .from('battle_events')
        .insert({
          battle_id: battleId,
          event_type: 'response_submitted',
          user_id: currentUserId,
          event_data: { response: response }
        });
      
      setActiveBattle(updatedBattle);
      console.log('Battle response submitted successfully');
      
      return { success: true, data: updatedBattle };
      
    } catch (error) {
      console.error('Error submitting battle response:', error);
      return { success: false, error };
    }
  };

  /**
   * NEW: Complete battle with scores
   * @param {string} battleId - Battle ID
   * @param {Object} scores - Player scores
   * @returns {Promise} - Result of the operation
   */
  const completeBattle = async (battleId, scores) => {
    if (!battleId || !scores) return { success: false };
    
    try {
      const { player1_score, player2_score, player1_id, player2_id } = scores;
      
      // Determine winner
      let winner = null;
      if (player1_score > player2_score) {
        winner = player1_id;
      } else if (player2_score > player1_score) {
        winner = player2_id;
      }
      
      const { data: updatedBattle, error } = await supabase
        .from('battles')
        .update({ 
          player1_score,
          player2_score,
          winner: winner,
          status: 'completed'
        })
        .eq('id', battleId)
        .select()
        .single();
        
      if (error) {
        console.error('Error updating battle with scores:', error);
        throw error;
      }
      
      // Create battle event
      await supabase
        .from('battle_events')
        .insert({
          battle_id: battleId,
          event_type: 'battle_completed',
          user_id: currentUserId,
          event_data: { scores, winner }
        });
      
      // Update the associated invite status to 'completed' after battle completion
      if (updatedBattle.invite_id) {
        try {
          const { error: updateError } = await supabase
            .from('friend_invites')
            .update({ 
              status: 'completed',
              completed_at: new Date().toISOString()
            })
            .eq('id', updatedBattle.invite_id);
            
          if (updateError) {
            console.warn('Error updating invite status after battle completion:', updateError);
          } else {
            console.log('Invite status updated to completed after battle completion');
          }
        } catch (updateError) {
          console.warn('Error updating invite status after battle completion:', updateError);
        }
      }
      
      setActiveBattle(updatedBattle);
      console.log('Battle completed successfully');
      
      return { success: true, data: updatedBattle };
      
    } catch (error) {
      console.error('Error completing battle:', error);
      return { success: false, error };
    }
  };

  /**
   * Send invite to a single friend
   * @param {string} friendId - Friend user ID to invite
   * @param {string} battleType - Type of battle ('solo' or 'team')
   * @param {Object} battleConfig - Battle configuration (NEW)
   * @returns {Promise} - Result of the operation
   */
  const sendInvite = async (friendId, battleType = 'solo', battleConfig = null) => {
    if (!currentUserId || !friendId) return { success: false };
    
    try {
      console.log(`Sending ${battleType} battle invite to friend: ${friendId}`);
      console.log('Current user ID:', currentUserId);
      console.log('Friend ID:', friendId);
      
      // Create a single invite record with battle config
      const invite = {
        sender_id: currentUserId,
        receiver_id: friendId,
        status: 'pending',
        battle_type: battleType,
        battle_config: battleConfig,  // NEW: Include battle configuration
        created_at: new Date().toISOString()  // Add created_at timestamp
      };
      
      console.log('Invite object:', invite);
      
      // Always create a new invite - don't check for existing ones
      // This allows multiple invites between the same users
      console.log('Creating new invite with data:', invite);
      
      // Check for any existing invites between these users for debugging
      const { data: existingInvites, error: checkError } = await supabase
        .from('friend_invites')
        .select('*')
        .eq('sender_id', currentUserId)
        .eq('receiver_id', friendId);
        
      if (!checkError && existingInvites) {
        console.log(`Found ${existingInvites.length} existing invites between users:`, existingInvites);
      }
      
      const { data: insertData, error: insertError } = await supabase
        .from('friend_invites')
        .insert(invite)
        .select()
        .single();
        
      if (insertError) {
        console.error('Error inserting new invite:', insertError);
        console.error('Error details:', {
          code: insertError.code,
          message: insertError.message,
          details: insertError.details,
          hint: insertError.hint
        });
        throw insertError;
      }
      
      console.log('Successfully created new invite:', insertData);
      const result = { data: insertData, error: null };
      
      const { data, error } = result;
        
      if (error) {
        console.error('Error upserting invite:', error);
        throw error;
      }
      
      console.log('Upsert result:', data);
      
      // Get the newly created invite with receiver profile
      const newInvite = data; // Use the data from the insert operation
      let fetchError = null;
        
      console.log('Fetch result:', { newInvite, fetchError });
        
      // If we have a new invite, fetch the receiver profile separately
      if (newInvite && !fetchError) {
        const { data: receiverProfile, error: receiverProfileError } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', friendId)
          .single();
          
        if (receiverProfile && !receiverProfileError) {
          // Add receiver profile information to the invite
          newInvite.receiver = receiverProfile;
        }
      }
        
      if (fetchError) {
        console.error('Error fetching new invite:', fetchError);
        throw fetchError;
      }
      
      // Update sent invites list
      setSentInvites(prev => {
        // Remove any existing invite to this friend and add the new one
        const filtered = prev.filter(invite => 
          invite.receiver_id !== friendId || invite.status !== 'pending'
        );
        return [...filtered, newInvite];
      });
      
      console.log(`Successfully sent invite to friend: ${friendId}`);
      
      // Force refresh invites to make sure we have the latest data
      loadInvites();
      
      return { success: true, data: newInvite };
      
    } catch (error) {
      console.error('Error sending invites:', error);
      return { success: false, error };
    }
  };
  
  /**
   * Respond to an invite (accept or decline)
   * @param {string} inviteId - ID of the invite to respond to
   * @param {string} status - New status ('accepted' or 'declined')
   * @param {string} battleId - Optional battle ID to set when accepting
   * @returns {Promise} - Result of the operation
   */
  const respondToInvite = async (inviteId, status, battleId = null) => {
    if (!currentUserId || !inviteId) return { success: false };
    if (!['accepted', 'declined'].includes(status)) {
      return { success: false, error: 'Invalid status' };
    }
    
    try {
      console.log(`=== RESPONDING TO INVITE ===`);
      console.log(`Invite ID: ${inviteId}`);
      console.log(`Status: ${status}`);
      console.log(`Current User ID: ${currentUserId}`);
      if (battleId) {
        console.log(`Setting battle_id: ${battleId}`);
      }
      
      // Prepare update data
      const updateData = { status };
      if (status === 'accepted') {
        updateData.accepted_at = new Date().toISOString();
        if (battleId) {
          updateData.battle_id = battleId;
        }
      }
      
      console.log(`Updating invite with data:`, updateData);
      const { data, error } = await supabase
        .from('friend_invites')
        .update(updateData)
        .eq('id', inviteId)
        .eq('receiver_id', currentUserId)
        .select()
        .single();
        
      if (error) {
        console.error(`Error updating invite:`, error);
        throw error;
      }
      
      console.log(`Invite updated successfully:`, data);
      
      // Update local state
      setReceivedInvites(prev => 
        prev.filter(invite => invite.id !== inviteId)
      );
      
      // Trigger a refresh of all invites to ensure state is current
      loadInvites();
      
      console.log(`Successfully ${status === 'accepted' ? 'accepted' : 'declined'} invite ${inviteId}`);
      return { success: true, data };
    } catch (error) {
      console.error(`Error ${status === 'accepted' ? 'accepting' : 'declining'} invite:`, error);
      return { success: false, error };
    }
  };
  
  // Manually refresh invites
  const refreshInvites = () => {
    loadInvites();
  };

  // Clear processed invites (useful for testing)
  const clearProcessedInvites = () => {
    setProcessedInvites(new Set());
    console.log('Processed invites cleared');
  };

  // Test function to manually trigger navigation (for debugging)
  const testNavigation = async (battleId, battleType = 'team-vs-ai') => {
    console.log('=== MANUAL NAVIGATION TEST ===');
    console.log('Battle ID:', battleId);
    console.log('Battle Type:', battleType);
    
    // Test the subscription by manually updating an invite
    if (sentInvites.length > 0) {
      const testInvite = sentInvites[0];
      console.log('Testing subscription with invite:', testInvite.id);
      
      // Try to update the invite to trigger the subscription
      const { data, error } = await supabase
        .from('friend_invites')
        .update({ 
          status: 'accepted',
          accepted_at: new Date().toISOString(),
          battle_id: battleId
        })
        .eq('id', testInvite.id)
        .select()
        .single();
        
      if (error) {
        console.error('Error testing subscription:', error);
      } else {
        console.log('Test update successful:', data);
      }
    }
    
    try {
      // Get the battle details
      const { data: battleData, error: battleError } = await supabase
        .from('battles')
        .select('*')
        .eq('id', battleId)
        .single();
        
      if (battleError) {
        console.error('Error fetching battle data:', battleError);
        return;
      }
      
      console.log('Battle data:', battleData);
      
      // Navigate to appropriate battle arena
      const isSoloBattle = battleData.battle_type === 'solo';
      const battleConfig = battleData.battle_config || {};
      
      // Get opponent name from profiles table
      let opponentName = 'Opponent';
      try {
        const { data: opponentProfile } = await supabase
          .from('profiles')
          .select('username, email')
          .eq('id', battleData.player2_id)
          .single();
        
        if (opponentProfile) {
          opponentName = opponentProfile.username || opponentProfile.email || 'Opponent';
        }
      } catch (profileError) {
        console.warn('Could not fetch opponent profile:', profileError);
      }
      
      // Navigate to appropriate battle arena with battle state
      const battleUrl = isSoloBattle ? '/battle-arena' : '/team-battle-arena';
      const state = isSoloBattle ? {
        battleId: battleData.id,
        battleType: 'user-vs-user',
        battleConfig: battleConfig,
        opponentId: battleData.player2_id,
        opponentName: opponentName,
        isInviteBattle: true,
        isInviter: true
      } : {
        battleId: battleData.id,
        battleType: 'team-vs-ai',
        battleConfig: battleConfig,
        teammateId: battleData.player2_id,
        teammateName: opponentName,
        isInviteBattle: true,
        isInviter: true
      };
      
      // Store state and navigate
      sessionStorage.setItem('battleState', JSON.stringify(state));
      
      // Ensure we have all required state properties
      const navigationState = {
        ...state,
        selectedModel: battleConfig.selectedModel || { name: 'AI Model' },
        selectedLayer: battleConfig.selectedLayer || { name: 'Battle Layer' },
        difficulty: battleConfig.difficulty || 'Medium',
        battleFocus: battleConfig.battleFocus || 'Creative',
        scenarioType: battleConfig.scenarioType || 'N/A'
      };
      
      console.log('Navigating to:', battleUrl);
      console.log('Navigation state:', navigationState);
      
      navigate(battleUrl, { 
        state: navigationState,
        replace: true
      });
      
      console.log('=== NAVIGATION TEST COMPLETE ===');
    } catch (error) {
      console.error('Error in test navigation:', error);
    }
  };

  // Test function to test subscription (for debugging)
  const testSubscription = async () => {
    console.log('=== TESTING SUBSCRIPTION ===');
    console.log('Current user ID:', currentUserId);
    console.log('Sent invites:', sentInvites);
    console.log('Received invites:', receivedInvites);
    
    if (sentInvites.length > 0) {
      const testInvite = sentInvites[0];
      console.log('Testing with invite:', testInvite);
      
      // Try to update the invite to trigger the subscription
      const { data, error } = await supabase
        .from('friend_invites')
        .update({ 
          status: 'accepted',
          accepted_at: new Date().toISOString(),
          battle_id: 'test-battle-id'
        })
        .eq('id', testInvite.id)
        .select()
        .single();
        
      if (error) {
        console.error('Error testing subscription:', error);
      } else {
        console.log('Test update successful:', data);
      }
    } else {
      console.log('No sent invites to test with');
    }
  };

  // Clean up old pending invites (useful for maintenance)
  const cleanupOldInvites = async () => {
    if (!currentUserId) return { success: false };
    
    try {
      // Update old pending invites to 'expired' status instead of deleting
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      
      const { error } = await supabase
        .from('friend_invites')
        .update({ 
          status: 'expired',
          expired_at: new Date().toISOString()
        })
        .eq('receiver_id', currentUserId)
        .eq('status', 'pending')
        .lt('created_at', fiveMinutesAgo);
        
      if (error) {
        console.error('Error cleaning up old invites:', error);
        return { success: false, error };
      }
      
      console.log('Old pending invites marked as expired (older than 5 minutes)');
      loadInvites(); // Refresh the invites list
      return { success: true };
    } catch (error) {
      console.error('Error cleaning up old invites:', error);
      return { success: false, error };
    }
  };
  
  /**
   * Send invites to multiple friends
   * @param {Array} friendIds - Array of friend user IDs to invite
   * @param {string} battleType - Type of battle ('solo' or 'team')
   * @param {Object} battleConfig - Battle configuration (NEW)
   * @returns {Promise} - Result of the operation
   */
  const sendInvites = async (friendIds, battleType = 'solo', battleConfig = null) => {
    if (!currentUserId || !friendIds.length) return { success: false };
    
    console.log(`Sending ${battleType} battle invites to ${friendIds.length} friends:`, friendIds);
    
    try {
      const results = [];
      
      // Send invites to all selected friends
      for (const friendId of friendIds) {
        console.log(`Sending invite to friend: ${friendId}`);
        const result = await sendInvite(friendId, battleType, battleConfig);
        results.push({ friendId, result });
        
        if (!result.success) {
          console.error(`Failed to send invite to ${friendId}:`, result.error);
        }
      }
      
      // Check if all invites were sent successfully
      const allSuccessful = results.every(r => r.result.success);
      
      if (allSuccessful) {
        console.log(`Successfully sent invites to all ${friendIds.length} friends`);
        return { success: true, data: results };
      } else {
        console.warn('Some invites failed to send:', results.filter(r => !r.result.success));
        return { success: false, error: 'Some invites failed to send', data: results };
      }
    } catch (error) {
      console.error('Error sending multiple invites:', error);
      return { success: false, error };
    }
  };
  
  // Context value
  const value = {
    receivedInvites,
    sentInvites,
    loading,
    activeBattle,
    battleLoading,
    sendInvite,
    sendInvites,
    acceptInvite: (inviteId, battleId = null) => respondToInvite(inviteId, 'accepted', battleId),
    declineInvite: (inviteId) => respondToInvite(inviteId, 'declined'),
    hasPendingInvites: receivedInvites.length > 0,
    refreshInvites,
    clearProcessedInvites,
    cleanupOldInvites,
    // NEW: Battle functions
    createBattle,
    getBattle,
    activateBattle,
    submitBattleResponse,
    completeBattle
  };
  
  return (
    <InviteContext.Provider value={value}>
      {children}
    </InviteContext.Provider>
  );
};

export default InviteProvider;
